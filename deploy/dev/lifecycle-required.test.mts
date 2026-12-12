import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { affectsDeployment } from './lifecycle-required.mts';

await describe('deployment lifecycle paths', async () => {
  await it('includes API, shared, infrastructure, workflows and build inputs', () => {
    for (const file of [
      'apps/api/src/main.ts', 'apps/api/migrations/migration.sql', 'apps/api/Dockerfile',
      'packages/shared/src/index.ts', 'deploy/dev/compose.yml', 'deploy/OPERATIONS.md',
      '.github/workflows/ci.yml', '.github/workflows/deploy-dev.yml',
      'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'turbo.json',
      'tsconfig.json', 'tsconfig.base.json', '.npmrc', '.dockerignore', '.env.example',
      'docker-compose.yml', 'docker-compose.override.yaml', 'Dockerfile', 'apps/web/package.json',
    ]) assert.equal(affectsDeployment(file), true, file);
  });

  await it('excludes frontend code, styles and unrelated documentation', () => {
    for (const file of [
      'apps/web/src/features/auth/login.tsx', 'apps/web/src/_app/styles/globals.css',
      'apps/web/README.md', 'README.md', 'docs/product.md', 'docs/workflow.md',
      '.github/pull_request_template.md', 'docs/deploy/notes.md', 'deploy-notes.md', '',
    ]) assert.equal(affectsDeployment(file), false, file);
  });
});

await describe('deployment lifecycle selection with real Git history', async () => {
  let root: string, base: string;
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const write = (file: string) => {
    fs.mkdirSync(join(root, file, '..'), { recursive: true });
    fs.writeFileSync(join(root, file), 'fixture\n');
  };
  const commit = () => { git('add', '.'); git('commit', '-qm', 'fixture'); return git('rev-parse', 'HEAD'); };
  const select = (event: string, head = '', baseSha = base) => {
    const output = join(root, 'output');
    fs.rmSync(output, { force: true });
    const result = spawnSync(process.execPath, [join(import.meta.dirname, 'lifecycle-required.mts')], {
      cwd: root, encoding: 'utf8',
      env: { ...process.env, GITHUB_EVENT_NAME: event, PR_BASE_SHA: baseSha, PR_HEAD_SHA: head, GITHUB_OUTPUT: output },
    });
    return { ...result, output: fs.existsSync(output) ? fs.readFileSync(output, 'utf8') : '' };
  };
  beforeEach(() => {
    root = fs.mkdtempSync(join(tmpdir(), 'lifecycle-paths-'));
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.test');
    write('apps/api/existing.ts'); write('README.md');
    base = commit();
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  await it('always runs for push, without PR revisions or Git history', () => {
    fs.rmSync(join(root, '.git'), { recursive: true });
    const result = select('push');
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.output, 'required=true\n');
  });

  await it('skips frontend-only PRs and ignores unrelated changes on main', () => {
    git('checkout', '-qb', 'feature');
    write('apps/web/styles.css'); const head = commit();
    git('checkout', '-q', 'main');
    write('deploy/main-only.yml'); const advancedBase = commit();
    const result = select('pull_request', head, advancedBase);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.output, 'required=false\n');
  });

  await it('checks all PR commits, including unusual filenames', () => {
    write('deploy/a\nb.yml'); commit();
    write('apps/web/styles.css'); const head = commit();
    const result = select('pull_request', head);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.output, 'required=true\n');
  });

  await it('includes deletion and renaming out of a relevant directory', () => {
    fs.renameSync(join(root, 'apps/api/existing.ts'), join(root, 'moved.ts'));
    const result = select('pull_request', commit());
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.output, 'required=true\n');
  });

  await it('fails CI instead of silently skipping on invalid or missing history', () => {
    for (const sha of ['', 'main', 'a'.repeat(40)]) {
      const result = select('pull_request', sha);
      assert.notEqual(result.status, 0);
      assert.equal(result.output, '');
    }
  });
});
