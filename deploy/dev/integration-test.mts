#!/usr/bin/env node
/** Exercise the installed engine against real Docker services in a temporary project.
 *
 * GitHub selection and registry delivery use local fixtures; Git, Compose, migrations,
 * HTTPS, image inspection, release activation, watermark and rollback run for real.
 * Never imports this module in CI's fast unit-test discovery.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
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
  for (const directory of [settings, state, base, join(scratch, 'tls'), join(scratch, 'acme')]) fs.mkdirSync(directory);
  configureHealth(`https://localhost:${httpsPort}/api/health`);
  const password = randomBytes(24).toString('hex');
  command(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-keyout', join(scratch, 'tls/privkey.pem'), '-out', join(scratch, 'tls/fullchain.pem'),
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost']);
  const hashed = command(['openssl', 'passwd', '-apr1', '-stdin'], { input: password });
  write(join(settings, 'mail.htpasswd'), `dev:${hashed}\n`);
  write(join(settings, 'grafana-admin-password'), password + '\n');
  fs.chmodSync(join(settings, 'grafana-admin-password'), 0o644);
  write(join(settings, 'stack.env'), `API_IMAGE=${baseImage}\nAPI_DOMAIN=localhost\nCORS_ORIGIN=http://localhost:3000\n` +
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
  let selected = first;
  engine.select = async () => selected;
  await engine.deploy(); current(first);
  stack(['exec', '-T', 'postgres', 'psql', '-U', 'messenger', '-d', 'messenger', '-v', 'ON_ERROR_STOP=1',
    '-c', "CREATE TABLE kan49_probe (value text); INSERT INTO kan49_probe VALUES ('persisted')"]);
  stack(['exec', '-T', 'redis', 'redis-cli', 'SET', 'kan49:probe', 'persisted']);
  stack(['exec', '-T', 'mailpit', '/mailpit', 'sendmail', 'probe@example.test'], { input: 'To: probe@example.test\nSubject: KAN49\n\npersisted\n' });
  const mailCount = () => stack(['exec', '-T', 'api', 'node', '-e',
    "fetch('http://mailpit:8025/mail/api/v1/messages').then(r=>r.json()).then(j=>console.log(j.total))"]);
  const before = mailCount(); assert(Number(before) > 0);
  selected = second;
  configureHealth(`https://localhost:${httpsPort}/missing-health`);
  try { await assert.rejects(engine.deploy()); }
  finally { configureHealth(`https://localhost:${httpsPort}/api/health`); }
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
