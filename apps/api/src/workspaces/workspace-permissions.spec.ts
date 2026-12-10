import {
  canChangeMemberRole,
  canDeleteWorkspace,
  canInviteWithRole,
  canLeaveWorkspace,
  canManageInvitations,
  canRemoveMember,
  canRenameWorkspace,
  canTransferOwnership,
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

  // Every pair (actor, target): a missing pair would be a hole in the matrix.
  it.each([
    ['owner', 'owner', false],
    ['owner', 'admin', true],
    ['owner', 'member', true],
    ['admin', 'owner', false],
    ['admin', 'admin', false],
    ['admin', 'member', false],
    ['member', 'owner', false],
    ['member', 'admin', false],
    ['member', 'member', false],
  ] as const)('change role: %s of %s → %s', (actor, target, allowed) => {
    expect(canChangeMemberRole(actor, target)).toBe(allowed);
  });

  it.each([
    ['owner', 'owner', false],
    ['owner', 'admin', true],
    ['owner', 'member', true],
    ['admin', 'owner', false],
    ['admin', 'admin', false],
    ['admin', 'member', true],
    ['member', 'owner', false],
    ['member', 'admin', false],
    ['member', 'member', false],
  ] as const)('remove: %s removes %s → %s', (actor, target, allowed) => {
    expect(canRemoveMember(actor, target)).toBe(allowed);
  });

  it.each([
    ['owner', false],
    ['admin', true],
    ['member', true],
  ] as const)('leave: %s → %s', (role, allowed) => {
    expect(canLeaveWorkspace(role)).toBe(allowed);
  });

  it.each([
    ['owner', true],
    ['admin', false],
    ['member', false],
  ] as const)('transfer ownership: %s → %s', (role, allowed) => {
    expect(canTransferOwnership(role)).toBe(allowed);
  });

  it.each([
    ['owner', true],
    ['admin', true],
    ['member', false],
  ] as const)('manage invitations: %s → %s', (role, allowed) => {
    expect(canManageInvitations(role)).toBe(allowed);
  });

  it.each([
    ['owner', 'admin', true],
    ['owner', 'member', true],
    ['admin', 'admin', false],
    ['admin', 'member', true],
    ['member', 'admin', false],
    ['member', 'member', false],
  ] as const)('invite: %s invites with %s → %s', (actor, role, allowed) => {
    expect(canInviteWithRole(actor, role)).toBe(allowed);
  });
});
