import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

export function affectsDeployment(file: string): boolean {
  return /^(apps\/api\/|packages\/shared\/|deploy\/|\.github\/workflows\/)/.test(file)
    || /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|turbo\.json|tsconfig[^/]*\.json|\.npmrc|\.dockerignore|\.env\.example|docker-compose[^/]*\.ya?ml|Dockerfile[^/]*)$/.test(file)
    // The API image copies the web manifest before installing workspace dependencies.
    || file === 'apps/web/package.json';
}

if (import.meta.main) {
  let required = true;
  if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
    const base = process.env.PR_BASE_SHA ?? '', head = process.env.PR_HEAD_SHA ?? '';
    if (![base, head].every(sha => /^[a-f0-9]{40}$/.test(sha))) throw new Error('Missing or invalid PR revisions');
    // NUL separators preserve unusual filenames; disabling renames checks both old and new paths.
    const files = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', `${base}...${head}`, '--'], { encoding: 'utf8' });
    required = files.split('\0').some(affectsDeployment);
  }
  const output = process.env.GITHUB_OUTPUT;
  if (!output) throw new Error('Missing GITHUB_OUTPUT');
  appendFileSync(output, `required=${required}\n`);
  console.log(`Deployment lifecycle required: ${required}`);
}
