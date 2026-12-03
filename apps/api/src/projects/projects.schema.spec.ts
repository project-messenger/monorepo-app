import {
  CreateProjectRequestSchema,
  UpdateProjectRequestSchema,
} from './projects.schema.js';

const ANN = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';
const BOB = '0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b';

describe('CreateProjectRequestSchema', () => {
  it('accepts a name alone', () => {
    expect(CreateProjectRequestSchema.parse({ name: ' Backend ' })).toEqual({
      name: 'Backend',
    });
  });

  it('accepts members with their roles and lower-cases their ids', () => {
    expect(
      CreateProjectRequestSchema.parse({
        name: 'Backend',
        description: '',
        members: [
          { userId: ANN.toUpperCase(), role: 'project_admin' },
          { userId: BOB, role: 'developer' },
        ],
      }),
    ).toEqual({
      name: 'Backend',
      description: '',
      members: [
        { userId: ANN, role: 'project_admin' },
        { userId: BOB, role: 'developer' },
      ],
    });
  });

  it('rejects a user listed twice, also in another case', () => {
    const result = CreateProjectRequestSchema.safeParse({
      name: 'Backend',
      members: [
        { userId: ANN, role: 'developer' },
        { userId: ANN.toUpperCase(), role: 'project_admin' },
      ],
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({
      path: ['members'],
      code: 'custom',
    });
  });

  it('rejects an unknown role', () => {
    const result = CreateProjectRequestSchema.safeParse({
      name: 'Backend',
      members: [{ userId: ANN, role: 'owner' }],
    });

    expect(result.error?.issues[0]).toMatchObject({
      path: ['members', 0, 'role'],
      code: 'invalid_value',
    });
  });

  it('rejects a blank name and a description over 1000 characters', () => {
    expect(CreateProjectRequestSchema.safeParse({ name: '  ' }).success).toBe(
      false,
    );
    expect(
      CreateProjectRequestSchema.safeParse({
        name: 'Backend',
        description: 'a'.repeat(1001),
      }).success,
    ).toBe(false);
  });
});

describe('UpdateProjectRequestSchema', () => {
  it('accepts a name, a description or both', () => {
    expect(UpdateProjectRequestSchema.parse({ name: 'Web' })).toEqual({
      name: 'Web',
    });
    expect(UpdateProjectRequestSchema.parse({ description: '' })).toEqual({
      description: '',
    });
  });

  it('rejects an empty body', () => {
    const result = UpdateProjectRequestSchema.safeParse({});

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({ path: [], code: 'custom' });
  });
});
