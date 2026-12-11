import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';

function invoke(failures = 0, response = 'DEPLOYED_SHA=' + 'a'.repeat(40), missingKey = false, host = 'vds.example.test', failureCode = 255, failedOutput = false) {
  const root = fs.mkdtempSync(join(tmpdir(), 'kan49-ssh-'));
  try {
    const binary = join(root, 'bin'), scratch = join(root, 'temporary');
    fs.mkdirSync(binary); fs.mkdirSync(scratch);
    const ssh = join(binary, 'ssh'), output = join(root, 'output'), countFile = join(root, 'count');
    fs.writeFileSync(ssh, `#!${process.execPath}
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
const args = process.argv.slice(2), key = args[args.indexOf('-i') + 1];
assert.equal(fs.statSync(key).mode & 0o777, 0o600);
assert.equal(fs.readFileSync(key, 'utf8').trim(), 'fixture-not-a-real-key');
assert(args.includes('StrictHostKeyChecking=yes'));
assert.deepEqual(args.slice(-4), ['deploy@' + process.env.FIXTURE_HOST, 'sudo', '-n', '/usr/local/sbin/messenger-dev-deploy']);
const file = process.env.FIXTURE_COUNT;
const count = fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8')) + 1 : 1;
fs.writeFileSync(file, String(count));
if (count <= Number(process.env.FIXTURE_FAILURES)) { console.error('Fixture command failed'); process.exit(Number(process.env.FIXTURE_FAILURE_CODE)); }
console.log(process.env.FIXTURE_RESPONSE);
`, { mode: 0o755 });
    fs.writeFileSync(join(binary, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    if (failedOutput) fs.writeFileSync(join(binary, 'tee'), '#!/bin/sh\ncat >/dev/null\nexit 1\n', { mode: 0o755 });
    const result = spawnSync('bash', [join(import.meta.dirname, 'reconcile.sh')], {
      encoding: 'utf8', timeout: 10_000,
      env: { ...process.env, PATH: binary + ':' + process.env.PATH, TMPDIR: scratch,
        DEPLOY_HOST: host, DEPLOY_KEY: missingKey ? '' : 'fixture-not-a-real-key', KNOWN_HOSTS: 'fixture-host-key', GITHUB_OUTPUT: output,
        FIXTURE_COUNT: countFile, FIXTURE_FAILURES: String(failures), FIXTURE_RESPONSE: response, FIXTURE_HOST: host,
        FIXTURE_FAILURE_CODE: String(failureCode) },
    });
    assert.ifError(result.error);
    assert.deepEqual(fs.readdirSync(scratch), [], 'Temporary SSH credentials must be removed');
    assert(!(result.stdout + result.stderr).includes('fixture-not-a-real-key'));
    return [result.status, fs.existsSync(countFile) ? Number(fs.readFileSync(countFile, 'utf8')) : 0,
      fs.existsSync(output) ? fs.readFileSync(output, 'utf8') : ''];
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

await it('retries temporary unavailability then succeeds', () => {
  assert.deepEqual(invoke(2), [0, 3, 'sha=' + 'a'.repeat(40) + '\n']);
});
await it('persistent unavailability fails after five attempts', () => {
  const [code, count, output] = invoke(10);
  assert.notEqual(code, 0); assert.deepEqual([count, output], [5, '']);
});
await it('does not retry a failed remote deployment command', () => {
  for (const code of [1, 2, 127]) {
    assert.deepEqual(invoke(2, undefined, false, 'vds.example.test', code), [code, 1, '']);
  }
});
await it('does not retry when local output fails', () => {
  assert.deepEqual(invoke(0, undefined, false, 'vds.example.test', 255, true), [1, 1, '']);
});
await it('does not claim success without server revision', () => {
  const [code, count, output] = invoke(0, 'not a deployment confirmation');
  assert.notEqual(code, 0); assert.deepEqual([count, output], [1, '']);
});
await it('missing secret fails before SSH', () => {
  const [code, count, output] = invoke(0, undefined, true);
  assert.notEqual(code, 0); assert.deepEqual([count, output], [0, '']);
});
await it('uses a configured IPv4 address with the fixed deploy account and command', () => {
  assert.deepEqual(invoke(0, undefined, false, '203.0.113.42'), [0, 1, 'sha=' + 'a'.repeat(40) + '\n']);
});
await it('rejects missing host, options, user overrides and shell syntax before SSH', () => {
  for (const host of ['', '-oProxyCommand=command', 'host -oProxyCommand=command', 'root@host',
    '$(touch should-not-exist)', 'host;command', 'host\ncommand', 'https://host']) {
    const [code, count, output] = invoke(0, undefined, false, host);
    assert.notEqual(code, 0); assert.deepEqual([count, output], [0, '']);
  }
});
