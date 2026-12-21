import {
  CreateProjectRequestSchema,
  ProjectKeySchema,
  UpdateProjectRequestSchema,
} from './projects.schema.js';

const ANN = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';
const BOB = '0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b';

describe('ProjectKeySchema', () => {
  it('trims and upper-cases a key, digits allowed after the first letter', () => {
    expect(ProjectKeySchema.parse('  web1  ')).toBe('WEB1');
    expect(ProjectKeySchema.parse('A1')).toBe('A1');
    expect(ProjectKeySchema.parse('ABCDEFGHIJ')).toBe('ABCDEFGHIJ');
  });

  it.each(['A', 'ABCDEFGHIJK', '1WEB', '_WEB', 'WEB-1', 'ВЕБ'])(
    'rejects %j',
    (key) => {
      expect(ProjectKeySchema.safeParse(key).success).toBe(false);
    },
  );
});

describe('CreateProjectRequestSchema', () => {
  it('accepts a name alone with a normalized key', () => {
    expect(
      CreateProjectRequestSchema.parse({ key: ' backend ', name: ' Backend ' }),
    ).toEqual({
      key: 'BACKEND',
      name: 'Backend',
    });
  });

  it('requires a key', () => {
    const result = CreateProjectRequestSchema.safeParse({ name: 'Backend' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({
      path: ['key'],
      code: 'invalid_type',
    });
  });

  it('accepts members with their roles and lower-cases their ids', () => {
    expect(
      CreateProjectRequestSchema.parse({
        key: 'BACKEND',
        name: 'Backend',
        description: '',
        members: [
          { userId: ANN.toUpperCase(), role: 'project_admin' },
          { userId: BOB, role: 'developer' },
        ],
      }),
    ).toEqual({
      key: 'BACKEND',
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
      key: 'BACKEND',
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
      key: 'BACKEND',
      name: 'Backend',
      members: [{ userId: ANN, role: 'owner' }],
    });

    expect(result.error?.issues[0]).toMatchObject({
      path: ['members', 0, 'role'],
      code: 'invalid_value',
    });
  });

  it('rejects a blank name and a description over 1000 characters', () => {
    expect(
      CreateProjectRequestSchema.safeParse({ key: 'BACKEND', name: '  ' })
        .success,
    ).toBe(false);
    expect(
      CreateProjectRequestSchema.safeParse({
        key: 'BACKEND',
        name: 'Backend',
        description: 'a'.repeat(1001),
      }).success,
    ).toBe(false);
  });
});

describe('UpdateProjectRequestSchema', () => {
  it('accepts a key, a name, a description or several of them', () => {
    expect(UpdateProjectRequestSchema.parse({ name: 'Web' })).toEqual({
      name: 'Web',
    });
    expect(UpdateProjectRequestSchema.parse({ description: '' })).toEqual({
      description: '',
    });
    expect(UpdateProjectRequestSchema.parse({ key: ' web ' })).toEqual({
      key: 'WEB',
    });
  });

  it('rejects an empty body', () => {
    const result = UpdateProjectRequestSchema.safeParse({});

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({ path: [], code: 'custom' });
  });
});
