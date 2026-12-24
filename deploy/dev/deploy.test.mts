import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { atomicJson, Deployment, IMAGE, latestVerified, locked, readDeploymentConfig, readJson, REPOSITORY, run, validateTree } from './deploy.mts';

const SHA = 'a'.repeat(40), OTHER = 'b'.repeat(40), image = `${IMAGE}@sha256:${'c'.repeat(64)}`;
const healthUrl = 'https://configured.example.test/api/ready';
const healthyCompose = (_release: string, _image: string, args: string[]) =>
  args.includes('--services') ? 'api\ngrafana\nmigrate' : args.includes('--all') ? 'api running healthy\ngrafana running healthy' : 'container';
const writeHealthResponse = (args: string[], body = '{"status":"ok"}') => {
  const output = args.indexOf('--output');
  assert(output >= 0);
  fs.writeFileSync(args[output + 1], body);
  return '';
};
const ciRun = (sha = SHA, number = 10, changes = {}) => ({
  head_sha: sha, run_number: number, head_branch: 'main', event: 'push', conclusion: 'success',
  head_repository: { full_name: REPOSITORY }, ...changes,
});

await describe('CI selection', async () => {
  await it('old rerun cannot replace newer success', async () => {
    assert.equal(await latestVerified(async () => ({ workflow_runs: [
      ciRun(OTHER, 2), ciRun(SHA, 10), ciRun(OTHER, 11, { event: 'pull_request' }),
      ciRun(OTHER, 12, { conclusion: 'failure' }), ciRun(OTHER, 13, { head_repository: { full_name: 'fork/repo' } }),
    ] })), SHA);
  });
  await it('empty and malformed revisions are rejected', async () => {
    for (const workflow_runs of [[], [ciRun('main; command')]]) {
      await assert.rejects(latestVerified(async () => ({ workflow_runs })));
    }
    for (const response of [null, {}, { workflow_runs: [null] }, { workflow_runs: [ciRun(SHA, NaN)] }]) {
      await assert.rejects(latestVerified(async () => response));
    }
  });
  await it('paginates', async () => {
    const batches = [Array.from({ length: 100 }, () => ciRun(OTHER, 2)), [ciRun(SHA, 10)]];
    assert.equal(await latestVerified(async () => ({ workflow_runs: batches.shift() })), SHA);
  });
});

await describe('host deployment', async () => {
  let engine: Deployment, root: string, release: string, commands: string[][];
  const state = (file: string) => readJson(join(engine.state, file));
  beforeEach(() => {
    root = fs.mkdtempSync(join(tmpdir(), 'kan49-unit-'));
    engine = new Deployment();
    [engine.base, engine.state, engine.settings] = ['base', 'state', 'settings'].map(name => join(root, name));
    release = join(engine.base, 'releases', SHA);
    for (const directory of [release, engine.state, join(engine.base, 'repository.git')]) {
      fs.mkdirSync(directory, { recursive: true });
    }
    fs.mkdirSync(engine.settings, { recursive: true, mode: 0o700 });
    fs.writeFileSync(join(engine.settings, 'stack.env'), 'POSTGRES_PASSWORD=fixture-secret\nAPI_IMAGE=previous\n');
    fs.writeFileSync(join(engine.settings, 'deploy.json'), JSON.stringify({ healthUrl }), { mode: 0o600 });
    engine.config = () => readDeploymentConfig(engine.settings, process.getuid?.());
    engine.uid = () => 0;
    engine.select = async () => SHA;
    commands = [];
    engine.run = args => {
      commands.push(args);
      if (args.includes('{{index .Config.Labels "org.opencontainers.image.revision"}}')) return SHA;
      if (args.includes('{{json .RepoDigests}}')) return JSON.stringify([image]);
      return '';
    };
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  await it('records digest and preserves secrets and legacy checkout', async () => {
    fs.mkdirSync(join(engine.base, 'stack'));
    let applied: string[] = [];
    engine.apply = (...args) => { applied = args; };
    await engine.deploy();
    assert(fs.statSync(join(engine.base, 'stack-kan48')).isDirectory());
    assert.equal(fs.realpathSync(join(engine.base, 'stack')), fs.realpathSync(release));
    assert.deepEqual(state('current.json'), { sha: SHA, image, status: 'healthy' });
    assert.match(fs.readFileSync(join(engine.settings, 'stack.env'), 'utf8'), /POSTGRES_PASSWORD=fixture-secret/);
    assert.equal(fs.statSync(join(engine.settings, 'stack.env')).mode & 0o777, 0o600);
    assert.deepEqual(applied, [release, image, healthUrl]);
  });
  await it('failed migration keeps current and blocks older deployment', async () => {
    atomicJson(join(engine.state, 'current.json'), { sha: 'previous' });
    engine.apply = () => { throw new Error('migration'); };
    await assert.rejects(engine.deploy());
    assert.deepEqual(state('attempt.json'), { sha: SHA, image, status: 'failed' });
    assert.deepEqual(state('current.json'), { sha: 'previous' });
    assert.equal(fs.readFileSync(join(engine.state, 'watermark'), 'utf8').trim(), SHA);
  });
  await it('rejects older revision before pull', async () => {
    fs.writeFileSync(join(engine.state, 'watermark'), OTHER);
    const original = engine.run;
    engine.run = args => { if (args.includes(OTHER)) throw new Error('stale'); return original(args); };
    engine.apply = () => assert.fail('must not apply');
    await assert.rejects(engine.deploy());
    assert(!commands.some(args => args.includes('pull')));
  });
  await it('paused deployment does not contact services', async () => {
    fs.writeFileSync(join(engine.settings, 'deploy-paused'), '');
    let selections = 0;
    engine.select = async () => { selections++; return SHA; };
    await assert.rejects(engine.deploy());
    assert.equal(selections, 0);
    assert.deepEqual(commands, []);
  });
  await it('migration failure never starts new API', () => {
    const calls: string[][] = [];
    engine.compose = (_release, _image, args) => {
      calls.push(args);
      if (args.includes('migrate')) throw new Error('migration failed');
      return '';
    };
    assert.throws(() => engine.apply(release, image, healthUrl));
    assert(!calls.some(args => args.at(-1) === '180'));
  });
  await it('verifies external health and running image', () => {
    engine.compose = healthyCompose;
    engine.run = args => {
      if (args[0] === 'curl') { assert.equal(args.at(-1), healthUrl); return writeHealthResponse(args); }
      return 'sha256:expected';
    };
    engine.apply(release, image, healthUrl);
    for (const health of ['{"status":"failed"}', '{"status":"ok"}', '{"status":"ok","extra":true}']) {
      engine.run = args => args[0] === 'curl' ? writeHealthResponse(args, health) : args.includes('{{.Image}}') ? 'wrong' : 'expected';
      assert.throws(() => engine.apply(release, image, healthUrl));
    }
  });
  for (const failure of ['transport', 'json', 'status']) {
    await it(`removes the temporary health response after ${failure} failure`, () => {
      engine.compose = healthyCompose;
      let response = '';
      engine.run = args => {
        if (args[0] === 'curl') {
          response = args[args.indexOf('--output') + 1];
          writeHealthResponse(args, failure === 'status' ? '{"status":"unavailable"}' : '{"sta');
          if (failure === 'transport') throw new Error('fixture transport failure');
        }
        return '';
      };
      assert.throws(() => engine.verify(release, image, healthUrl),
        failure === 'transport' ? /fixture transport failure/ : failure === 'json' ? SyntaxError : /External API health failed/);
      assert(response);
      assert(!fs.existsSync(response));
      assert(!fs.existsSync(join(response, '..')));
    });
  }
  await it('rollback pauses reconciliation and uses saved digest', async () => {
    atomicJson(join(engine.state, `${SHA}.json`), { image });
    let applied: string[] = [];
    engine.apply = (...args) => { applied = args; };
    await engine.deploy(SHA);
    assert(fs.existsSync(join(engine.settings, 'deploy-paused')));
    assert.deepEqual(applied, [release, image, healthUrl]);
  });
  await it('reconciles a healthy current version without migrating or reloading nginx', async t => {
    const output = t.mock.method(console, 'log', () => {});
    atomicJson(join(engine.state, 'current.json'), { sha: SHA, image, status: 'healthy' });
    const checks: string[][] = [];
    engine.compose = (...args) => { checks.push(args[2]); return healthyCompose(args[0], args[1], args[2]); };
    const original = engine.run;
    engine.run = args => {
      if (args[0] === 'curl') { assert.equal(args.at(-1), healthUrl); return writeHealthResponse(args); }
      if (args.includes('{{.Image}}') || args.includes('{{.Id}}')) return 'sha256:expected';
      return original(args);
    };
    await engine.deploy();
    assert(!checks.some(args => args.includes('up') || args.includes('run') || args.includes('reload')));
    assert(checks.some(args => args.includes('--all')));
    assert.deepEqual(state('attempt.json'), { sha: SHA, image, status: 'healthy' });
    assert.deepEqual(output.mock.calls.map(call => call.arguments[0]), [`UNCHANGED_SHA=${SHA}`, `DEPLOYED_SHA=${SHA}`]);
  });
  for (const failure of ['readiness', 'image', 'stopped', 'monitoring']) {
    await it(`reapplies the same revision when the current stack fails verification (${failure})`, async () => {
      atomicJson(join(engine.state, 'current.json'), { sha: SHA, image, status: 'healthy' });
      engine.compose = (...args) => {
        if (failure === 'stopped') throw new Error('stack stopped');
        if (failure === 'monitoring' && args[2].includes('--all')) return 'api running healthy\ngrafana exited';
        return healthyCompose(args[0], args[1], args[2]);
      };
      const original = engine.run;
      engine.run = args => {
        if (args[0] === 'curl') {
          if (failure === 'readiness') throw new Error('503 unavailable');
          return writeHealthResponse(args);
        }
        if (args.includes('{{.Image}}')) return 'wrong';
        if (args.includes('{{.Id}}')) return 'expected';
        return original(args);
      };
      let applications = 0;
      engine.apply = () => { applications++; };
      await engine.deploy();
      assert.equal(applications, 1);
    });
  }
  await it('never records a healthy deployment after readiness fails', async () => {
    atomicJson(join(engine.state, 'current.json'), { sha: OTHER, image, status: 'healthy' });
    engine.compose = healthyCompose;
    const original = engine.run;
    engine.run = args => {
      if (args[0] === 'curl') { assert.equal(args.at(-1), healthUrl); throw new Error('503 unavailable'); }
      return original(args);
    };
    await assert.rejects(engine.deploy(), /503 unavailable/);
    assert.deepEqual(state('current.json'), { sha: OTHER, image, status: 'healthy' });
    assert.deepEqual(state('attempt.json'), { sha: SHA, image, status: 'failed' });
  });
  await it('rejects unprivileged calls, invalid rollback and mismatched image metadata', async () => {
    engine.uid = () => 1000;
    await assert.rejects(engine.deploy());
    engine.uid = () => 0;
    await assert.rejects(engine.deploy('../escape'));
    atomicJson(join(engine.state, `${SHA}.json`), { image: 'untrusted:latest' });
    await assert.rejects(engine.deploy(SHA));
    engine.run = () => 'wrong revision';
    await assert.rejects(engine.deploy());
    assert(!fs.existsSync(join(engine.state, 'watermark')));
  });
  await it('uses the trusted health URL despite caller environment overrides', async () => {
    const keys = ['HEALTH_URL', 'DEPLOY_HEALTH_URL', 'DEPLOY_CONFIG'];
    const previous = keys.map(key => process.env[key]);
    try {
      for (const key of keys) process.env[key] = 'https://attacker.example.test/fake-health';
      let actual = '';
      engine.apply = (_release, _image, url) => { actual = url; };
      await engine.deploy();
      assert.equal(actual, healthUrl);
    } finally {
      keys.forEach((key, index) => {
        if (previous[index] === undefined) delete process.env[key];
        else process.env[key] = previous[index];
      });
    }
  });
  await it('rejects malformed health configuration before contacting services', async () => {
    let selections = 0;
    engine.select = async () => { selections++; return SHA; };
    for (const config of [{}, { healthUrl, extra: true }, { healthUrl: 1 }, ...[
      'http://example.test/health', 'file:///etc/passwd', 'https://user:password@example.test/health',
      'https://example.test/health?token=secret', 'https://example.test/health#fragment',
      ' https://example.test/health', 'https://example.test/health\n', '--config=/tmp/attacker',
      'https://example.test/api/health', 'https://example.test/api/docs',
    ].map(healthUrl => ({ healthUrl }))]) {
      fs.writeFileSync(join(engine.settings, 'deploy.json'), JSON.stringify(config));
      await assert.rejects(engine.deploy());
    }
    fs.writeFileSync(join(engine.settings, 'deploy.json'), '{invalid JSON');
    await assert.rejects(engine.deploy());
    assert.equal(selections, 0);
    assert.deepEqual(commands, []);
  });
  await it('rejects missing, writable, foreign-owned or symlinked configuration', async () => {
    const file = join(engine.settings, 'deploy.json');
    fs.chmodSync(file, 0o666);
    await assert.rejects(engine.deploy());
    fs.chmodSync(file, 0o600);
    fs.chmodSync(engine.settings, 0o777);
    await assert.rejects(engine.deploy());
    fs.chmodSync(engine.settings, 0o700);
    assert.throws(() => readDeploymentConfig(engine.settings, (process.getuid?.() ?? 0) + 1));
    fs.renameSync(file, `${file}.real`); fs.symlinkSync(`${file}.real`, file);
    await assert.rejects(engine.deploy());
    fs.unlinkSync(file); fs.renameSync(`${file}.real`, file);
    const real = engine.settings + '.real';
    fs.renameSync(engine.settings, real); fs.symlinkSync(real, engine.settings);
    await assert.rejects(engine.deploy());
    fs.unlinkSync(engine.settings); fs.renameSync(real, engine.settings);
    fs.unlinkSync(file);
    await assert.rejects(engine.deploy());
    assert.deepEqual(commands, []);
  });

  await it('records a failed preparation when the selected image is not available', async () => {
    atomicJson(join(engine.state, 'current.json'), { sha: OTHER });
    const original = engine.run;
    engine.run = args => {
      if (args[0] === 'docker' && args[1] === 'pull') throw new Error('registry unavailable');
      return original(args);
    };
    await assert.rejects(engine.deploy());
    assert.deepEqual(state('attempt.json'), { sha: SHA, status: 'failed', phase: 'preparation' });
    assert.deepEqual(state('current.json'), { sha: OTHER });
    assert(!fs.existsSync(join(engine.state, 'watermark')));
  });

  await it('preserves the previous watermark if writing its replacement fails', async () => {
    const watermark = join(engine.state, 'watermark');
    fs.writeFileSync(watermark, OTHER + '\n');
    fs.mkdirSync(`${watermark}.next`);
    let applied = false;
    engine.apply = () => { applied = true; };
    await assert.rejects(engine.deploy());
    assert.equal(fs.readFileSync(watermark, 'utf8'), OTHER + '\n');
    assert.equal(applied, false);
    assert.deepEqual(state('attempt.json'), { sha: SHA, status: 'failed', phase: 'preparation' });
  });

  await it('does not switch the release when preparation of stack.env fails', async () => {
    const previous = join(engine.base, 'releases', OTHER), stack = join(engine.base, 'stack');
    fs.mkdirSync(previous); fs.symlinkSync(previous, stack);
    const envFile = join(engine.settings, 'stack.env'), contents = fs.readFileSync(envFile, 'utf8');
    fs.mkdirSync(`${envFile}.next`);
    engine.apply = () => {};
    await assert.rejects(engine.deploy());
    assert.equal(fs.realpathSync(stack), previous);
    assert.equal(fs.readFileSync(envFile, 'utf8'), contents);
  });

  for (const legacy of [false, true]) {
    await it(`restores the previous release/image pair after a failed environment publication (legacy=${legacy})`, () => {
      const stack = join(engine.base, 'stack'), previous = join(engine.base, 'releases', OTHER);
      if (legacy) fs.mkdirSync(stack);
      else { fs.mkdirSync(previous); fs.symlinkSync(previous, stack); }
      const envFile = join(engine.settings, 'stack.env'), contents = fs.readFileSync(envFile, 'utf8');
      const mutableFs = createRequire(import.meta.url)('node:fs') as typeof import('node:fs');
      const rename = mutableFs.renameSync;
      try {
        mutableFs.renameSync = (from, to) => {
          if (to === envFile) throw new Error('fixture environment publication failure');
          rename(from, to);
        };
        syncBuiltinESMExports();
        assert.throws(() => engine.activate(release, image), /fixture environment publication failure/);
        assert.equal(fs.realpathSync(stack), legacy ? join(engine.base, 'stack-kan48') : previous);
        assert.equal(fs.readFileSync(envFile, 'utf8'), contents);
      } finally { mutableFs.renameSync = rename; syncBuiltinESMExports(); }
    });
  }
});

await it('release tree rejects symlinks, submodules and escaping paths', () => {
  validateTree(`100644 blob ${SHA}\tdeploy/dev/compose.yml\0`);
  for (const entry of [`120000 blob ${SHA}\tdeploy/dev/link`, `160000 commit ${SHA}\tdeploy/dev/module`,
    `100644 blob ${SHA}\tdeploy/dev/../../escape`, `100644 blob ${SHA}\tother/file`, '']) {
    assert.throws(() => validateTree(entry + '\0'));
  }
});

await it('concurrent requests hold the host lock through activation and release it after failure', async () => {
  const root = fs.mkdtempSync(join(tmpdir(), 'kan49-lock-'));
  try {
    const worker = join(root, 'worker.mts'), marker = join(root, 'active'), log = join(root, 'log');
    fs.writeFileSync(worker, `import * as fs from 'node:fs';
const marker = ${JSON.stringify(marker)}, log = ${JSON.stringify(log)};
const fd = fs.openSync(marker, 'wx');
fs.appendFileSync(log, 'start\\n');
await new Promise(resolve => setTimeout(resolve, 100));
fs.closeSync(fd); fs.unlinkSync(marker); fs.appendFileSync(log, 'activated\\n');`);
    await Promise.all([locked([process.execPath, worker], root), locked([process.execPath, worker], root)]);
    assert.equal(fs.readFileSync(log, 'utf8'), 'start\nactivated\nstart\nactivated\n');
    await assert.rejects(locked([process.execPath, '-e', 'process.exit(1)'], root));
    await locked([process.execPath, worker], root);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

await it('skips a busy timer tick and propagates worker failures once the lock is free', () => {
  const service = fs.readFileSync(join(import.meta.dirname, 'systemd/messenger-dev-deploy.service'), 'utf8');
  const start = service.match(/^ExecStart=(.+)$/m);
  assert(start);
  const [flock, ...args] = start[1].split(' ');
  const lockIndex = args.indexOf('/var/lib/messenger-dev/deploy.lock');
  assert(lockIndex > 0);
  assert.deepEqual(args.slice(lockIndex + 1), [
    '/usr/bin/env', '-i', 'PATH=/usr/bin:/bin', 'HOME=/root', '/usr/bin/node',
    '/usr/local/lib/messenger-dev/deploy.mts', '--locked', 'deploy',
  ]);
  assert.match(service, /^SuccessExitStatus=75$/m);
  const root = fs.mkdtempSync(join(tmpdir(), 'kan144-timer-'));
  try {
    const lock = join(root, 'deploy.lock');
    const tick = [...args.slice(0, lockIndex), lock, 'false'];
    // The outer flock holds the lock for the entire simulated timer tick.
    const busy = spawnSync(flock, [lock, flock, ...tick], { timeout: 5000 });
    assert.ifError(busy.error);
    assert.equal(busy.status, 75);
    assert.equal(spawnSync(flock, tick).status, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

await it('subprocesses receive literal arguments and reject failure', () => {
  const literal = '$(touch should-not-exist); `exit 1`';
  assert.equal(run([process.execPath, '-e', 'console.log(process.argv[1])', literal], { capture: true }), literal);
  assert.throws(() => run([process.execPath, '-e', 'process.exit(1)']));
});

await it('keeps secrets from a malformed api.env out of Compose deployment logs', () => {
  const root = fs.mkdtempSync(join(tmpdir(), 'kan49-compose-'));
  try {
    const secret = 'fixture-oauth-secret';
    fs.writeFileSync(join(root, 'stack.env'), '');
    fs.writeFileSync(join(root, 'api.env'), `GITHUB_CLIENT_SECRET=\n${secret}’\n`);
    fs.writeFileSync(join(root, 'docker'), `#!${process.execPath}
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
const args = process.argv.slice(2);
const envFile = join(dirname(args[args.indexOf('--env-file') + 1]), 'api.env');
const malformedLine = readFileSync(envFile, 'utf8').split('\\n')[1];
console.log(malformedLine);
console.error('failed to read api.env: line 2: unexpected character in variable name "' + malformedLine + '"');
process.exitCode = 1;
`, { mode: 0o755 });
    const worker = `
import { Deployment } from ${JSON.stringify(new URL('./deploy.mts', import.meta.url).href)};
const engine = new Deployment();
engine.settings = process.argv[1];
engine[process.argv[2]]('fixture-release', 'fixture-image', 'https://fixture.example.test/api/ready');
`;
    for (const phase of ['apply', 'verify']) {
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', worker, root, phase], {
        encoding: 'utf8', timeout: 10_000, env: { ...process.env, PATH: `${root}:${process.env.PATH}` },
      });
      assert.ifError(result.error);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert(!result.stderr.includes(secret), 'Compose error leaked the fixture secret');
      assert.match(result.stderr, /Docker Compose config failed/);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

await it('installed wrapper rejects caller arguments before invoking deployment', () => {
  const script = fs.readFileSync(join(import.meta.dirname, 'install-deploy.sh'), 'utf8');
  assert.match(script, /env -i PATH=\/usr\/bin:\/bin HOME=\/root \/usr\/bin\/node/);
  assert.match(script, /deploy ALL=\(root\) NOPASSWD: \/usr\/local\/sbin\/messenger-dev-deploy ""/);
  const root = fs.mkdtempSync(join(tmpdir(), 'kan49-wrapper-'));
  try {
    const wrapper = join(root, 'messenger-dev-deploy');
    fs.writeFileSync(wrapper, script.split("<<'EOF'\n")[1].split('\nEOF')[0]);
    const result = spawnSync('sh', [wrapper, 'rollback', SHA], { encoding: 'utf8', timeout: 1000 });
    assert.ifError(result.error);
    assert.equal(result.status, 2);
    assert.equal(result.stdout + result.stderr, '');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
