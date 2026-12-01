import {
  canDeleteWorkspace,
  canRenameWorkspace,
} from './workspace-permissions.js';

// The matrix of docs/permissions.md, row by row.
describe('workspace permissions', () => {
  it.each([
    ['owner', true],
    ['admin', true],
    ['member', false],
  ] as const)('rename: %s → %s', (role, allowed) => {
    expect(canRenameWorkspace(role)).toBe(allowed);
  });

  it.each([
    ['owner', true],
    ['admin', false],
    ['member', false],
  ] as const)('delete: %s → %s', (role, allowed) => {
    expect(canDeleteWorkspace(role)).toBe(allowed);
  });
});
