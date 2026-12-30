import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import {
  clientToServerEventDocs,
  messageErrorDescriptions,
  sendMessageErrorDescriptions,
  serverToClientEventDocs,
  syncMessageErrorDescriptions,
} from '../src/socket-docs.ts';
import { WEBSOCKET_DOCS_PATH, renderSocketDocs } from './generate-socket-docs.ts';

test('lists every client and server event with its description', () => {
  const markdown = renderSocketDocs();
  for (const [name, doc] of Object.entries(clientToServerEventDocs)) {
    assert.ok(markdown.includes(`### \`${name}\``), `missing client event ${name}`);
    assert.ok(markdown.includes(doc.summary), `missing summary of ${name}`);
  }
  for (const [name, doc] of Object.entries(serverToClientEventDocs)) {
    assert.ok(markdown.includes(`### \`${name}\``), `missing server event ${name}`);
    assert.ok(markdown.includes(doc.summary), `missing summary of ${name}`);
  }
});

test('lists every field of a server event payload', () => {
  const markdown = renderSocketDocs();
  for (const [name, doc] of Object.entries(serverToClientEventDocs)) {
    const start = markdown.indexOf(`### \`${name}\``);
    const next = markdown.indexOf('\n### `', start + 1);
    const section = markdown.slice(start, next === -1 ? undefined : next);
    for (const field of Object.keys(doc.payload.fields)) {
      assert.ok(
        section.includes(`| \`${field}\` |`),
        `missing field ${field} of ${name}`,
      );
    }
  }
});

test('describes every message error code', () => {
  const markdown = renderSocketDocs();
  for (const [code, description] of Object.entries(messageErrorDescriptions)) {
    assert.ok(markdown.includes(`\`${code}\``), `missing error code ${code}`);
    assert.ok(markdown.includes(description), `missing description of ${code}`);
  }
  for (const [code, description] of Object.entries(sendMessageErrorDescriptions)) {
    assert.ok(markdown.includes(`\`${code}\``), `missing send error code ${code}`);
    assert.ok(markdown.includes(description), `missing send description of ${code}`);
  }
  for (const [code, description] of Object.entries(syncMessageErrorDescriptions)) {
    assert.ok(markdown.includes(`\`${code}\``), `missing sync error code ${code}`);
    assert.ok(markdown.includes(description), `missing sync description of ${code}`);
  }
});

test('docs/websocket.md matches the generator output', async () => {
  const written = await readFile(WEBSOCKET_DOCS_PATH, 'utf8');
  assert.equal(
    written,
    renderSocketDocs(),
    "docs/websocket.md is out of date: run 'pnpm --filter @app/shared docs:generate'",
  );
});

test('docs:check accepts the committed file', () => {
  execFileSync(
    process.execPath,
    [join(import.meta.dirname, 'generate-socket-docs.ts'), '--check'],
    { stdio: 'pipe' },
  );
});
