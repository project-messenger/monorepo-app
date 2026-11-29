import { CreateWorkspaceRequestSchema } from './workspaces.schema.js';

describe('CreateWorkspaceRequestSchema', () => {
  it('trims the name', () => {
    expect(CreateWorkspaceRequestSchema.parse({ name: '  Dev team ' })).toEqual(
      { name: 'Dev team' },
    );
  });

  it('rejects a name of spaces only', () => {
    const result = CreateWorkspaceRequestSchema.safeParse({ name: '   ' });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({
      path: ['name'],
      code: 'too_small',
    });
  });

  it('rejects a name longer than 100 characters', () => {
    expect(
      CreateWorkspaceRequestSchema.safeParse({ name: 'a'.repeat(101) }).success,
    ).toBe(false);
  });
});
