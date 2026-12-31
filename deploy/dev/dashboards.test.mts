import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { dashboards } from './dashboards.mts';

await test('repeated provisioning writes one complete JSON file per dashboard', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'grafana-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const generate = () => execFileSync(process.execPath, [join(import.meta.dirname, 'dashboards.mts'), directory]);
  generate();
  const file = join(directory, 'overview.json');
  const first = readFileSync(file, 'utf8');
  generate();
  assert.equal(readFileSync(file, 'utf8'), first);
  assert.deepEqual(readdirSync(directory).sort(), Object.keys(dashboards).map(name => name + '.json').sort());
  for (const [name, dashboard] of Object.entries(dashboards)) {
    const json = JSON.parse(readFileSync(join(directory, name + '.json'), 'utf8'));
    assert.equal(json.uid, dashboard.uid);
    assert.deepEqual(json.links.map((link: { url: string }) => link.url.split('/')[3]),
      Object.values(dashboards).filter(other => other !== dashboard).map(peer => peer.uid));
  }
});

await test('Grafana panels stay inside the 24-column grid without overlaps', () => {
  for (const { title, panels } of Object.values(dashboards)) {
    const occupied = new Set<string>();
    for (const { gridPos: { x, y, w, h } } of panels) {
      assert(x >= 0 && x + w <= 24 && y >= 0 && w > 0 && h > 0, title);
      for (let col = x; col < x + w; col++) {
        for (let row = y; row < y + h; row++) {
          const cell = col + ',' + row;
          assert(!occupied.has(cell), title + ' at ' + cell);
          occupied.add(cell);
        }
      }
    }
  }
});
