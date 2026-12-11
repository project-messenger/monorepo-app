import {
  canAddProjectMember,
  canChangeProjectRole,
  canCreateProject,
  canDeleteProject,
  canEditProject,
  canRemoveProjectMember,
  canSeeProject,
  canSeeProjectMembers,
} from './project-permissions.js';

// The project rows of docs/permissions.md, row by row. `null` is "not in the
// project".
describe('project permissions', () => {
  it.each([
    ['owner', true],
    ['admin', true],
    ['member', false],
  ] as const)('create: %s → %s', (role, allowed) => {
    expect(canCreateProject(role)).toBe(allowed);
  });

  it.each([
    ['owner', true],
    ['admin', true],
    ['member', false],
  ] as const)('delete: %s → %s, in the project or not', (role, allowed) => {
    expect(canDeleteProject(role)).toBe(allowed);
  });

  // Every pair (workspace role, project role).
  it.each([
    ['owner', null, true],
    ['owner', 'developer', true],
    ['admin', null, true],
    ['admin', 'project_admin', true],
    ['member', null, false],
    ['member', 'developer', true],
    ['member', 'project_admin', true],
  ] as const)('see the project: %s, %s → %s', (ws, project, allowed) => {
    expect(canSeeProject(ws, project)).toBe(allowed);
  });

  it.each([
    [null, false],
    ['developer', true],
    ['project_admin', true],
  ] as const)('see the members: %s → %s', (project, allowed) => {
    expect(canSeeProjectMembers(project)).toBe(allowed);
  });

  it.each([
    [null, false],
    ['developer', false],
    ['project_admin', true],
  ] as const)('edit / remove members: %s → %s', (project, allowed) => {
    expect(canEditProject(project)).toBe(allowed);
    expect(canRemoveProjectMember(project)).toBe(allowed);
  });

  // [workspace role, project role, the target is the caller, allowed]
  it.each([
    ['member', 'project_admin', false, true],
    ['member', 'project_admin', true, true],
    ['member', 'developer', false, false],
    ['member', 'developer', true, false],
    ['owner', null, true, true],
    ['admin', null, true, true],
    ['owner', null, false, false],
    ['admin', 'developer', false, false],
  ] as const)(
    'add a member: %s, %s, self %s → %s',
    (ws, project, self, allowed) => {
      expect(canAddProjectMember(ws, project, self)).toBe(allowed);
    },
  );

  it.each([
    ['member', 'project_admin', false, true],
    ['member', 'project_admin', true, true],
    ['member', 'developer', true, false],
    ['owner', 'developer', true, true],
    ['admin', 'developer', true, true],
    ['admin', 'developer', false, false],
    // Not in the project: join first (POST …/members).
    ['owner', null, true, false],
  ] as const)(
    'change a role: %s, %s, self %s → %s',
    (ws, project, self, allowed) => {
      expect(canChangeProjectRole(ws, project, self)).toBe(allowed);
    },
  );
});
