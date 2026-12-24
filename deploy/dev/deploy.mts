#!/usr/bin/env node
// Trusted host entry point; install outside the checkout, owned by root.
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export const REPOSITORY = 'project-messenger/monorepo-app';
export const IMAGE = 'ghcr.io/project-messenger/monorepo-app-api';
const SHA = /^[0-9a-f]{40}$/;
const DIGEST = new RegExp(`^${IMAGE.replaceAll('.', '\\.')}@sha256:[0-9a-f]{64}$`);
export type RunOptions = { capture?: boolean; quiet?: boolean; input?: string; env?: NodeJS.ProcessEnv };
class ComposeError extends Error {}
export const readJson = (file: string): unknown => JSON.parse(fs.readFileSync(file, 'utf8'));
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function readDeploymentConfig(settings: string, ownerUid = 0): { healthUrl: string } {
  const file = join(settings, 'deploy.json');
  const directory = fs.lstatSync(settings), metadata = fs.lstatSync(file);
  if (!directory.isDirectory() || directory.uid !== ownerUid || (directory.mode & 0o022) !== 0 ||
      !metadata.isFile() || metadata.uid !== ownerUid || (metadata.mode & 0o077) !== 0) {
    throw new Error('Deployment configuration must be administrator-owned and protected');
  }
  const config = readJson(file);
  if (!object(config) || Object.keys(config).length !== 1 || typeof config.healthUrl !== 'string' ||
      /\s/.test(config.healthUrl)) throw new Error('Invalid deployment configuration');
  const url = new URL(config.healthUrl);
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.search || url.hash) {
    throw new Error('Health URL must use HTTPS without credentials, query or fragment');
  }
  if (url.pathname !== '/api/ready') throw new Error('Deployment health URL must use /api/ready');
  return { healthUrl: url.href };
}

export async function requestJson(url: string): Promise<unknown> {
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'User-Agent': 'messenger-dev' };
  if (process.env.GH_TOKEN) headers.Authorization = `Bearer ${process.env.GH_TOKEN}`;
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error('GitHub request failed');
  return response.json();
}

export async function latestVerified(request: typeof requestJson): Promise<string> {
  // run_number follows push order; a rerun of an old commit keeps its number.
  const runs: { sha: string; number: number }[] = [];
  for (let page = 1; page <= 10; page++) {
    const data = await request(`https://api.github.com/repos/${REPOSITORY}/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=100&page=${page}`);
    if (!object(data) || !Array.isArray(data.workflow_runs)) throw new Error('Invalid CI response');
    for (const run of data.workflow_runs) {
      if (!object(run)) throw new Error('Invalid CI run');
      if (!object(run.head_repository) || run.head_repository.full_name !== REPOSITORY ||
          run.head_branch !== 'main' || run.event !== 'push' || run.conclusion !== 'success') continue;
      if (typeof run.head_sha !== 'string' || typeof run.run_number !== 'number' ||
          !Number.isSafeInteger(run.run_number)) throw new Error('Invalid CI revision');
      runs.push({ sha: run.head_sha, number: run.run_number });
    }
    // GitHub limits filtered searches to 1000 results; newest runs come first.
    if (data.workflow_runs.length < 100) break;
  }
  const latest = runs.sort((a, b) => b.number - a.number)[0];
  if (!latest || !SHA.test(latest.sha)) throw new Error('No valid successful main CI run');
  return latest.sha;
}

export function run(args: string[], options: RunOptions = {}): string {
  const output = options.quiet ? 'ignore' : 'inherit';
  const result = spawnSync(args[0], args.slice(1), {
    encoding: 'utf8', timeout: 600_000, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024,
    stdio: [options.input === undefined ? 'inherit' : 'pipe', options.capture ? 'pipe' : output, output],
    input: options.input, env: options.env,
  });
  if (result.error || result.status !== 0) throw new Error('Command failed');
  return result.stdout?.trim() ?? '';
}

export function atomicJson(file: string, value: unknown): void {
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value) + '\n');
  fs.renameSync(temporary, file);
}

// Git restores only regular files from the selected tree, without executing checkout hooks.
export function validateTree(tree: string): void {
  const entries = tree.split('\0').filter(Boolean);
  if (!entries.length) throw new Error('Empty release tree');
  for (const entry of entries) {
    const match = /^(100644|100755) blob [0-9a-f]{40}\t((?:deploy\/dev|apps\/api\/migrations)\/.+)$/.exec(entry);
    if (!match || match[2].split('/').some(part => part === '..' || part === '.')) throw new Error('Unsafe release tree');
  }
}

// The CLI runs the whole worker under the host's flock, including rollback and activation.
export async function locked(command: string[], state: string): Promise<void> {
  fs.mkdirSync(state, { recursive: true });
  await new Promise<void>((resolve, reject) => {
    const child = spawn('flock', ['--exclusive', '--close', join(state, 'deploy.lock'), ...command], { stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error('Locked deployment failed')));
  });
}

export class Deployment {
  base = '/opt/messenger-dev';
  state = '/var/lib/messenger-dev';
  settings = '/etc/messenger-dev';
  config = () => readDeploymentConfig(this.settings);
  migrationContainer = 'messenger-dev-migrate';
  run = run;
  select = () => latestVerified(requestJson);
  uid = () => process.geteuid?.();

  compose(release: string, image: string, args: string[], options: RunOptions = {}): string {
    // This process is started by env -i; no caller's Compose variables survive sudo.
    try {
      // Compose and its containers can print secrets, even during config --quiet.
      return this.run(['docker', 'compose', '--env-file', join(this.settings, 'stack.env'),
        '-f', join(release, 'deploy/dev/compose.yml'), ...args], { ...options, quiet: true, env: { ...process.env, API_IMAGE: image } });
    } catch {
      throw new ComposeError(`Docker Compose ${args[0]} failed; inspect Compose on the VDS`);
    }
  }

  apply(release: string, image: string, healthUrl: string): void {
    this.compose(release, image, ['config', '--quiet']);
    this.compose(release, image, ['up', '-d', '--wait', '--wait-timeout', '180', 'postgres', 'redis']);
    // A disconnected/timed-out Docker client may leave its container running.
    // A fixed name prevents a later attempt from starting a second migrator.
    this.compose(release, image, ['run', '--rm', '--name', this.migrationContainer, 'migrate']);
    this.compose(release, image, ['up', '-d', '--wait', '--wait-timeout', '180']);
    // Mounted templates can change without changing Compose container definitions.
    this.compose(release, image, ['exec', '-T', 'nginx', 'nginx', '-t']);
    this.compose(release, image, ['exec', '-T', 'nginx', 'nginx', '-s', 'reload']);
    this.verify(release, image, healthUrl);
  }

  verify(release: string, image: string, healthUrl: string): void {
    const services = this.compose(release, image, ['config', '--services'], { capture: true }).split('\n').filter(name => name !== 'migrate');
    const states = this.compose(release, image, ['ps', '--all', '--format', '{{.Service}} {{.State}} {{.Health}}'], { capture: true });
    const healthy = new Set(states.split('\n').filter(line => /^\S+ running(?: healthy)?\s*$/.test(line)).map(line => line.split(' ')[0]));
    if (services.some(service => !healthy.has(service))) throw new Error('Deployment services are not running and healthy');
    const directory = fs.mkdtempSync(join(this.state, '.health-')), response = join(directory, 'response.json');
    try {
      this.run(['curl', '--fail', '--silent', '--show-error', '--max-time', '15',
        '--retry', '5', '--retry-delay', '3', '--retry-all-errors', '--output', response, healthUrl]);
      if (!isDeepStrictEqual(readJson(response), { status: 'ok' })) throw new Error('External API health failed');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
    const container = this.compose(release, image, ['ps', '-q', 'api'], { capture: true });
    const actual = this.run(['docker', 'inspect', '--format', '{{.Image}}', container], { capture: true });
    const expected = this.run(['docker', 'image', 'inspect', '--format', '{{.Id}}', image], { capture: true });
    if (actual !== expected) throw new Error('Running API image does not match target');
  }

  activate(release: string, image: string): void {
    // Keep manual Compose commands and the existing Certbot hook on this image.
    const envFile = join(this.settings, 'stack.env');
    const lines = fs.readFileSync(envFile, 'utf8').trimEnd().split('\n').filter(line => !line.startsWith('API_IMAGE='));
    fs.writeFileSync(`${envFile}.next`, lines.join('\n') + `\nAPI_IMAGE=${image}\n`, { mode: 0o600 });
    fs.chmodSync(`${envFile}.next`, 0o600);
    // Preserve the KAN-48 checkout for diagnostics on the first transition.
    const stack = join(this.base, 'stack');
    const legacyRelease = join(this.base, 'stack-kan48');
    const legacy = fs.existsSync(stack) && !fs.lstatSync(stack).isSymbolicLink();
    const previousRelease = fs.existsSync(stack) ? legacy ? legacyRelease : fs.readlinkSync(stack) : undefined;
    const link = join(this.base, 'stack.next');
    fs.rmSync(link, { force: true });
    fs.symlinkSync(release, link);
    if (legacy) fs.renameSync(stack, legacyRelease);
    try {
      fs.renameSync(link, stack);
      fs.renameSync(`${envFile}.next`, envFile);
    } catch (error) {
      // Restore the old configuration/image pair if publication fails.
      if (previousRelease !== undefined) {
        fs.rmSync(link, { force: true });
        fs.symlinkSync(previousRelease, link);
        fs.renameSync(link, stack);
      } else fs.rmSync(stack, { force: true });
      throw error;
    }
  }

  async deploy(rollback?: string): Promise<void> {
    if (this.uid() !== 0) throw new Error('Run the installed command with sudo');
    const { healthUrl } = this.config();
    fs.mkdirSync(this.state, { recursive: true });
    if (!rollback && fs.existsSync(join(this.settings, 'deploy-paused'))) throw new Error('Automatic deployment paused by administrator');
    const attempt = join(this.state, 'attempt.json');
    let sha: string, image: string;
    if (rollback !== undefined) {
      if (!SHA.test(rollback)) throw new Error('Invalid rollback revision');
      const metadata = readJson(join(this.state, `${rollback}.json`));
      if (!object(metadata) || typeof metadata.image !== 'string' || !DIGEST.test(metadata.image)) throw new Error('Invalid saved image');
      // Reconciliation must not immediately undo an intentional rollback.
      fs.closeSync(fs.openSync(join(this.settings, 'deploy-paused'), 'a', 0o600));
      sha = rollback; image = metadata.image;
    } else {
      sha = await this.select();
      if (!SHA.test(sha)) throw new Error('Invalid CI revision');
      atomicJson(attempt, { sha, status: 'preparing' });
      try {
        const mirror = join(this.base, 'repository.git');
        if (!fs.existsSync(mirror)) this.run(['git', 'init', '--bare', mirror]);
        this.run(['git', '--git-dir', mirror, 'fetch', '--no-tags', `https://github.com/${REPOSITORY}.git`, '+refs/heads/main:refs/heads/main']);
        this.run(['git', '--git-dir', mirror, 'merge-base', '--is-ancestor', sha, 'main']);
        // Keep the highest attempted version even if health/migrations fail.
        const watermark = join(this.state, 'watermark');
        if (fs.existsSync(watermark)) this.run(['git', '--git-dir', mirror, 'merge-base', '--is-ancestor', fs.readFileSync(watermark, 'utf8').trim(), sha]);
        const tag = `${IMAGE}:${sha}`;
        this.run(['docker', 'pull', tag]);
        const revision = this.run(['docker', 'image', 'inspect', '--format', '{{index .Config.Labels "org.opencontainers.image.revision"}}', tag], { capture: true });
        if (revision !== sha) throw new Error('Image revision label does not match CI');
        const digests: unknown = JSON.parse(this.run(['docker', 'image', 'inspect', '--format', '{{json .RepoDigests}}', tag], { capture: true }));
        const digest = Array.isArray(digests) && digests.find((d: unknown): d is string => typeof d === 'string' && DIGEST.test(d));
        if (!digest) throw new Error('Image digest missing');
        image = digest;
        const releases = join(this.base, 'releases'), release = join(releases, sha);
        fs.mkdirSync(releases, { recursive: true });
        if (!fs.existsSync(release)) {
          const directory = fs.mkdtempSync(join(releases, '.release-'));
          try {
            validateTree(this.run(['git', '--git-dir', mirror, 'ls-tree', '-rz', sha, '--', 'deploy/dev', 'apps/api/migrations'], { capture: true }));
            this.run(['git', '--git-dir', mirror, '--work-tree', directory, 'restore', `--source=${sha}`, '--worktree', '--', 'deploy/dev', 'apps/api/migrations']);
            fs.renameSync(directory, release);
          } finally { fs.rmSync(directory, { recursive: true, force: true }); }
        }
        fs.writeFileSync(`${watermark}.next`, sha + '\n');
        fs.renameSync(`${watermark}.next`, watermark);
      } catch (error) {
        atomicJson(attempt, { sha, status: 'failed', phase: 'preparation' });
        throw error;
      }
    }
    const release = join(this.base, 'releases', sha);
    atomicJson(attempt, { sha, image, status: 'running' });
    let unchanged = false;
    const current = join(this.state, 'current.json');
    if (!rollback && fs.existsSync(current) &&
        isDeepStrictEqual(readJson(current), { sha, image, status: 'healthy' })) {
      // Metadata alone cannot prove that containers are still running and ready.
      try { this.verify(release, image, healthUrl); unchanged = true; }
      catch { /* Reapply the selected version to recover an unhealthy or stopped stack. */ }
    }
    try {
      if (!unchanged) this.apply(release, image, healthUrl);
      this.activate(release, image);
    }
    catch (error) { atomicJson(attempt, { sha, image, status: 'failed' }); throw error; }
    const metadata = { sha, image, status: 'healthy' };
    for (const file of [`${sha}.json`, 'current.json', 'attempt.json']) atomicJson(join(this.state, file), metadata);
    if (unchanged) console.log(`UNCHANGED_SHA=${sha}`);
    console.log(`DEPLOYED_SHA=${sha}`);
  }
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2), worker = args[0] === '--locked';
    if (worker) args.shift();
    if (args.length === 1 && args[0] === 'select' && !worker) console.log(await latestVerified(requestJson));
    else if ((args.length === 1 && args[0] === 'deploy') || (args.length === 2 && args[0] === 'rollback' && SHA.test(args[1]))) {
      const engine = new Deployment();
      if (engine.uid() !== 0) throw new Error('Run the installed command with sudo');
      if (worker) await engine.deploy(args[1]);
      else await locked([process.execPath, import.meta.filename, '--locked', ...args], engine.state);
    } else throw new Error('Use select, deploy or rollback SHA');
  } catch (error) {
    // Never print subprocess environment, credentials, or remote response bodies.
    console.error(error instanceof ComposeError ? error.message : 'Deployment failed; inspect step output and attempt.json');
    process.exitCode = 1;
  }
}
