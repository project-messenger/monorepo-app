#!/usr/bin/env node
/** Exercise the installed engine against real Docker services in a temporary project.
 *
 * GitHub selection and registry delivery use local fixtures; Git, Compose, migrations,
 * HTTPS, image inspection, release activation, watermark and rollback run for real.
 * Never imports this module in CI's fast unit-test discovery.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Deployment, IMAGE, readDeploymentConfig, readJson, REPOSITORY, run } from './deploy.mts';
import type { RunOptions } from './deploy.mts';

const ROOT = resolve(import.meta.dirname, '../..');
const project = 'kan49-test-' + randomBytes(4).toString('hex');
const httpPort = process.env.KAN49_TEST_HTTP_PORT ?? '18090', httpsPort = process.env.KAN49_TEST_HTTPS_PORT ?? '18453';
const baseImage = process.env.KAN49_TEST_IMAGE ?? 'messenger-api:kan47';
const images: string[] = [], scratch = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'kan49-')));
const source = join(scratch, 'source'), settings = join(scratch, 'settings'), state = join(scratch, 'state'), base = join(scratch, 'base');
const command = (args: string[], options: RunOptions = {}) => run(args, { capture: true, ...options });
const git = (...args: string[]) => command(['git', '-C', source, ...args]);
const write = (file: string, value: string) => fs.writeFileSync(file, value);
const previousProject = process.env.COMPOSE_PROJECT_NAME;
process.env.COMPOSE_PROJECT_NAME = project;
const engine = new Deployment();
Object.assign(engine, { base, state, settings, migrationContainer: project + '-migrate', uid: () => 0 });
engine.config = () => readDeploymentConfig(settings, process.getuid?.());
const configureHealth = (healthUrl: string) => fs.writeFileSync(join(settings, 'deploy.json'), JSON.stringify({ healthUrl }), { mode: 0o600 });
let first = '';
const localImages = new Map<string, string>(), digestImages = new Map<string, string>();
const stack = (args: string[], options: RunOptions = {}) => command(['docker', 'compose', '--env-file', join(settings, 'stack.env'),
  '-f', join(base, 'stack/deploy/dev/compose.yml'), ...args], { ...options, env: { ...process.env, API_IMAGE: localImages.get(`${IMAGE}:${first}`) } });
const current = (sha: string) => assert.deepEqual(readJson(join(state, 'current.json')), { sha, image: [...digestImages].find(([, v]) => v === localImages.get(`${IMAGE}:${sha}`))?.[0], status: 'healthy' });
let cleanupFailed = false;

try {
  fs.cpSync(join(ROOT, 'deploy/dev'), join(source, 'deploy/dev'), { recursive: true });
  fs.cpSync(join(ROOT, 'apps/api/migrations'), join(source, 'apps/api/migrations'), { recursive: true });
  git('init', '-b', 'main');
  git('config', 'user.name', 'KAN-49 fixture'); git('config', 'user.email', 'fixture@example.test');
  git('add', '.'); git('commit', '-m', 'Fixture A');
  first = git('rev-parse', 'HEAD');
  write(join(source, 'deploy/dev/fixture-version'), 'B\n');
  git('add', '.'); git('commit', '-m', 'Fixture B');
  const second = git('rev-parse', 'HEAD');
  write(join(source, 'deploy/dev/migrate.mjs'), "throw new Error('KAN49 injected migration failure');\n");
  git('add', '.'); git('commit', '-m', 'Fixture failed migration');
  const failed = git('rev-parse', 'HEAD');
  for (const sha of [first, second, failed]) {
    const image = `${project}:${sha}`;
    images.push(image);
    command(['docker', 'build', '--quiet', '-t', image, '-'], { input: `FROM ${baseImage}\nLABEL org.opencontainers.image.revision=${sha}\n` });
    const id = command(['docker', 'image', 'inspect', '--format', '{{.Id}}', image]);
    localImages.set(`${IMAGE}:${sha}`, image); digestImages.set(`${IMAGE}@${id}`, image);
  }
  for (const directory of [state, base, join(scratch, 'tls'), join(scratch, 'acme')]) fs.mkdirSync(directory);
  fs.mkdirSync(settings, { mode: 0o700 });
  let requests = 0;
  const server = createServer((_request, response) => {
    requests++;
    const body = '{"status":"ok"}';
    response.writeHead(200, { 'Content-Length': Buffer.byteLength(body), Connection: 'close' });
    response.end(requests === 1 ? '{"sta' : body);
  });
  try {
    await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
    const address = server.address();
    assert(address && typeof address === 'object');
    // The server stays responsive while a child exercises the synchronous deployment command.
    const worker = `
import { Deployment, run } from ${JSON.stringify(new URL('./deploy.mts', import.meta.url).href)};
const engine = new Deployment();
engine.state = process.argv[1];
engine.compose = (_release, _image, args) => args.includes('--services') ? 'api' : args.includes('--all') ? 'api running healthy' : 'container';
engine.run = (args, options) => args[0] === 'curl' ? run(args, options) : 'sha256:expected';
engine.verify('fixture', 'fixture', process.argv[2]);`;
    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', worker, engine.state, `http://127.0.0.1:${address.port}/api/ready`],
        { stdio: ['ignore', 'ignore', 'pipe'], timeout: 10_000, killSignal: 'SIGKILL' });
      let errors = '';
      child.stderr.on('data', (data: Buffer) => { errors += data.toString(); });
      child.on('error', reject);
      child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Health worker failed: ${errors}`)));
    });
    assert.equal(requests, 2);
    assert(!fs.readdirSync(engine.state).some(name => name.startsWith('.health-')));
  } finally { await new Promise<void>(resolve => { server.close(() => resolve()); }); }
  console.log('PASS: real curl retry replaces a truncated response and removes temporary files');
  configureHealth(`https://localhost:${httpsPort}/api/ready`);
  const password = randomBytes(24).toString('hex');
  command(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-keyout', join(scratch, 'tls/privkey.pem'), '-out', join(scratch, 'tls/fullchain.pem'),
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost']);
  const hashed = command(['openssl', 'passwd', '-apr1', '-stdin'], { input: password });
  write(join(settings, 'mail.htpasswd'), `dev:${hashed}\n`);
  write(join(settings, 'grafana-admin-password'), password + '\n');
  fs.chmodSync(join(settings, 'grafana-admin-password'), 0o644);
  fs.mkdirSync(join(scratch, 'textfile'));
  write(join(settings, 'metrics-password'), randomBytes(32).toString('hex') + '\n');
  fs.chmodSync(join(settings, 'metrics-password'), 0o644);
  write(join(settings, 'stack.env'), `API_IMAGE=${baseImage}\nAPI_DOMAIN=localhost\nCORS_ORIGIN=http://localhost:3000\n` +
    `METRICS_HOST_FILE=./monitoring/test-host.yml\nMETRICS_TEXTFILE_DIR=${scratch}/textfile\nMETRICS_PASSWORD_FILE=${settings}/metrics-password\n` +
    `POSTGRES_DB=messenger\nPOSTGRES_USER=messenger\nPOSTGRES_PASSWORD=${password}\n` +
    `TLS_CERTS_DIR=${scratch}/tls\nACME_WEBROOT=${scratch}/acme\nMAIL_AUTH_FILE=${settings}/mail.htpasswd\nHTTP_BIND=127.0.0.1\n` +
    `GRAFANA_ADMIN_PASSWORD_FILE=${settings}/grafana-admin-password\nGRAFANA_PUBLIC_PORT=:${httpsPort}\nHTTP_PORT=${httpPort}\nHTTPS_PORT=${httpsPort}\n`);
  fs.chmodSync(join(settings, 'stack.env'), 0o600);
  engine.run = (original, options?: RunOptions) => {
    let args = [...original];
    if (args[0] === 'docker' && args[1] === 'pull') return command(['docker', 'image', 'inspect', localImages.get(args[2]) ?? args[2]]);
    if (args.includes('{{json .RepoDigests}}')) {
      const id = command(['docker', 'image', 'inspect', '--format', '{{.Id}}', localImages.get(args.at(-1) ?? '') ?? '']);
      return JSON.stringify([`${IMAGE}@${id}`]);
    }
    args = args.map(arg => localImages.get(arg) ?? digestImages.get(arg) ?? arg);
    if (args[0] === 'git' && args.includes('fetch')) args = args.map(arg => arg === `https://github.com/${REPOSITORY}.git` ? source : arg);
    if (args[0] === 'curl') args.push('--cacert', join(scratch, 'tls/fullchain.pem'));
    if (options?.env) options = { ...options, env: { ...options.env, API_IMAGE: digestImages.get(options.env.API_IMAGE ?? '') ?? options.env.API_IMAGE } };
    return run(args, options);
  };
  let selected = first, failReadiness = false;
  const realRun = engine.run;
  engine.run = (args, options) => {
    if (args[0] === 'curl' && failReadiness) {
      failReadiness = false;
      stack(['stop', 'redis']);
      assert.equal(command(['curl', '--fail', '--silent', '--show-error', '--cacert', join(scratch, 'tls/fullchain.pem'),
        `https://localhost:${httpsPort}/api/health`]), '{"status":"ok"}');
    }
    return realRun(args, options);
  };
  engine.select = async () => selected;
  const manual = join(base, 'stack');
  fs.mkdirSync(manual);
  git('--work-tree', manual, 'restore', `--source=${first}`, '--worktree', '--', 'deploy/dev', 'apps/api/migrations');
  stack(['up', '-d', '--wait', 'postgres']);
  command(['bash', 'deploy/dev/monitoring/prepare-postgres.sh', stack(['ps', '-q', 'postgres']), join(settings, 'metrics-password')]);
  engine.apply(manual, baseImage, `https://localhost:${httpsPort}/api/ready`);
  stack(['exec', '-T', 'postgres', 'psql', '-U', 'messenger', '-d', 'messenger', '-v', 'ON_ERROR_STOP=1',
    '-c', "CREATE TABLE kan49_probe (value text); INSERT INTO kan49_probe VALUES ('persisted')"]);
  stack(['exec', '-T', 'redis', 'redis-cli', 'SET', 'kan49:probe', 'persisted']);
  stack(['exec', '-T', 'mailpit', '/mailpit', 'sendmail', 'probe@example.test'], { input: 'To: probe@example.test\nSubject: KAN49\n\npersisted\n' });
  const mailCount = () => stack(['exec', '-T', 'api', 'node', '-e',
    "fetch('http://mailpit:8025/mail/api/v1/messages').then(r=>r.json()).then(j=>console.log(j.total))"]);
  const before = mailCount(); assert(Number(before) > 0);
  // Execute the documented recovery commands with only host paths/TLS changed for this fixture.
  const operations = fs.readFileSync(join(ROOT, 'deploy/OPERATIONS.md'), 'utf8');
  const section = operations.split('### Восстановление первой ручной версии\n')[1].split('### Данные и сертификаты')[0];
  const recovery = [...section.matchAll(/bash <<'SH'\n([\s\S]*?)\nSH/g)].map(match => match[1]
    .replaceAll('/var/lib/messenger-dev', state).replaceAll('/etc/messenger-dev', settings)
    .replaceAll('/opt/messenger-dev', base)
    .replaceAll('https://95.182.102.76/api/ready', `--cacert ${scratch}/tls/fullchain.pem https://localhost:${httpsPort}/api/ready`));
  assert.equal(recovery.length, 2);
  write(join(settings, 'deploy-paused'), '');
  command(['bash', '-c', recovery[0]]);
  fs.unlinkSync(join(settings, 'deploy-paused'));
  failReadiness = true;
  await assert.rejects(engine.deploy());
  assert(!fs.existsSync(join(state, 'current.json')));
  assert(!fs.existsSync(join(base, 'stack-kan48')));
  await assert.rejects(engine.deploy(first));
  write(join(settings, 'deploy-paused'), '');
  command(['bash', '-c', recovery[1]]);
  const restored = command(['docker', 'inspect', '--format', '{{.Image}}', stack(['ps', '-q', 'api'])]);
  assert.equal(restored, fs.readFileSync(join(state, 'manual-recovery/image.id'), 'utf8').trim());
  assert(fs.existsSync(join(settings, 'deploy-paused')));
  assert(!fs.existsSync(join(state, 'current.json')));
  assert.equal(stack(['exec', '-T', 'postgres', 'psql', '-U', 'messenger', '-d', 'messenger', '-Atc', 'SELECT value FROM kan49_probe']), 'persisted');
  assert.equal(stack(['exec', '-T', 'redis', 'redis-cli', 'GET', 'kan49:probe']), 'persisted');
  assert.equal(mailCount(), before);
  console.log('PASS: documented recovery restores the manual image/configuration and data after the first deployment fails readiness');
  fs.unlinkSync(join(settings, 'deploy-paused'));
  await engine.deploy(); current(first);
  const observed: string[][] = [], observeRun = engine.run;
  engine.run = (args, options) => { observed.push(args); return observeRun(args, options); };
  try { await engine.deploy(); current(first); }
  finally { engine.run = observeRun; }
  assert(!observed.some(args => args[0] === 'docker' && args.includes('compose') &&
    (args.includes('run') || args.includes('up') || args.includes('reload'))));
  console.log('PASS: healthy same-revision reconciliation verifies readiness/image without migration or nginx reload');
  selected = second;
  failReadiness = true;
  await assert.rejects(engine.deploy());
  current(first);
  assert.deepEqual(readJson(join(state, 'attempt.json')), { sha: second, image: [...digestImages].find(([, v]) => v === localImages.get(`${IMAGE}:${second}`))?.[0], status: 'failed' });
  assert.equal(fs.readFileSync(join(state, 'watermark'), 'utf8').trim(), second);
  console.log('PASS: failed HTTPS check is recorded without claiming a successful deployment');
  await engine.deploy();
  assert.equal(fs.readFileSync(join(base, 'stack/deploy/dev/fixture-version'), 'utf8'), 'B\n'); current(second);
  console.log('PASS: real migrations, image change, matching configuration, HTTPS and activation');
  console.log('PASS: retry after failed HTTPS converges to the same target revision');
  selected = first;
  await assert.rejects(engine.deploy()); current(second);
  console.log('PASS: real Git ancestry blocks stale deployment');
  await engine.deploy(first);
  assert(fs.existsSync(join(settings, 'deploy-paused'))); current(first);
  console.log('PASS: real rollback to saved image/configuration and automatic deployment pause');
  stack(['down']); fs.unlinkSync(join(settings, 'deploy-paused')); selected = second;
  await engine.deploy();
  assert.equal(stack(['exec', '-T', 'postgres', 'psql', '-U', 'messenger', '-d', 'messenger', '-Atc', 'SELECT value FROM kan49_probe']), 'persisted');
  assert.equal(stack(['exec', '-T', 'redis', 'redis-cli', 'GET', 'kan49:probe']), 'persisted');
  assert.equal(mailCount(), before); assert(!stack(['logs', '--no-color']).includes(password));
  console.log('PASS: reconciliation after complete stack stop preserves PostgreSQL, Redis and mail; password absent from logs');
  stack(['stop', 'redis']);
  await engine.deploy(); current(second);
  assert.equal(stack(['exec', '-T', 'redis', 'redis-cli', 'GET', 'kan49:probe']), 'persisted');
  console.log('PASS: same-revision reconciliation repairs failed readiness instead of skipping recovery');
  stack(['stop', 'alloy', 'postgres-exporter']);
  await engine.deploy(); current(second);
  assert.equal(stack(['ps', '--status', 'running', '--services', 'alloy']), 'alloy');
  assert.equal(stack(['ps', '--status', 'running', '--services', 'postgres-exporter']), 'postgres-exporter');
  console.log('PASS: same-revision reconciliation also repairs a stopped monitoring service');
  const migrations = join(scratch, 'timeout-migrations');
  fs.cpSync(join(source, 'apps/api/migrations'), migrations, { recursive: true });
  const pending = join(migrations, '20300101000000_kan49_timeout'); fs.mkdirSync(pending);
  const migrate = () => engine.compose(join(base, 'releases', second),
    [...digestImages].find(([, value]) => value === localImages.get(`${IMAGE}:${second}`))![0],
    ['run', '--rm', '--name', engine.migrationContainer, '-v', `${migrations}:/app/migrations:ro`, 'migrate']);
  const sql = (text: string) => stack(['exec', '-T', 'postgres', 'psql', '-U', 'messenger', '-d', 'messenger', '-Atc', text]);
  const postgres = stack(['ps', '-q', 'postgres']);
  command(['docker', 'exec', '-d', '-e', 'PGAPPNAME=kan49-lock', postgres, 'psql', '-U', 'messenger', '-d', 'messenger',
    '-c', 'BEGIN; LOCK TABLE kan49_probe IN ACCESS EXCLUSIVE MODE; SELECT pg_sleep(60); COMMIT']);
  try {
    const deadline = Date.now() + 5000;
    while (sql("SELECT count(*) FROM pg_stat_activity WHERE application_name = 'kan49-lock' AND wait_event = 'PgSleep'") !== '1') {
      assert(Date.now() < deadline, 'lock fixture did not start');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    write(join(pending, 'migration.sql'), 'ALTER TABLE kan49_probe ADD COLUMN timeout_probe text;');
    const start = Date.now(); assert.throws(migrate);
    assert(Date.now() - start < 30_000, 'lock wait exceeded the migration limit');
  } finally { sql("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'kan49-lock'"); }
  write(join(pending, 'migration.sql'), `
    ALTER TABLE kan49_probe ADD COLUMN timeout_probe text;
    --> statement-breakpoint
    SET LOCAL statement_timeout = '2s';
    --> statement-breakpoint
    SELECT pg_sleep(10);
  `);
  assert.throws(migrate);
  assert.match(stack(['logs', '--no-color', '--no-log-prefix', 'postgres']),
    /canceling statement due to statement timeout[^\n]*\n[^\n]*STATEMENT:\s+SELECT pg_sleep\(10\);/);
  assert.equal(sql("SELECT count(*) FROM information_schema.columns WHERE table_name = 'kan49_probe' AND column_name = 'timeout_probe'"), '0');
  write(join(pending, 'migration.sql'), `
    DO $$ BEGIN
      IF (SELECT setting FROM pg_settings WHERE name = 'statement_timeout') IS DISTINCT FROM '120000' THEN
        RAISE EXCEPTION 'Expected the default migration statement timeout of 120 seconds';
      END IF;
    END $$;
  `);
  migrate();
  assert(!command(['docker', 'ps', '-a', '--format', '{{.Names}}']).split('\n').includes(engine.migrationContainer));
  console.log('PASS: real lock/statement timeouts roll back SQL, remove the migrator and permit a successful retry');
  const beforeImage = stack(['ps', '-q', 'api']); selected = failed;
  await assert.rejects(engine.deploy());
  assert.equal(stack(['ps', '-q', 'api']), beforeImage); current(second);
  assert.deepEqual(readJson(join(state, 'attempt.json')), { sha: failed, image: [...digestImages].find(([, v]) => v === localImages.get(`${IMAGE}:${failed}`))?.[0], status: 'failed' });
  console.log('PASS: real migration failure preserves running API and records failed attempt');
} finally {
  const cleanup = (step: string, action: () => void) => {
    try { action(); }
    catch { cleanupFailed = true; console.error(`Cleanup failed: ${step}`); }
  };
  if (fs.existsSync(join(settings, 'stack.env'))) {
    cleanup('temporary Compose project', () => {
      command(['docker', 'compose', '--env-file', join(settings, 'stack.env'), '-f',
        join(fs.existsSync(join(base, 'stack')) ? base + '/stack' : source, 'deploy/dev/compose.yml'), 'down', '--volumes', '--remove-orphans']);
    });
  }
  for (const image of images) cleanup(`fixture image ${image}`, () => command(['docker', 'image', 'rm', image]));
  cleanup('temporary files', () => fs.rmSync(scratch, { recursive: true, force: true }));
  if (previousProject === undefined) delete process.env.COMPOSE_PROJECT_NAME;
  else process.env.COMPOSE_PROJECT_NAME = previousProject;
}
// Reached only when the scenario succeeded; never replace its original exception.
if (cleanupFailed) throw new Error('Integration test cleanup failed');
