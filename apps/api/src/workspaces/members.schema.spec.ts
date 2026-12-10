import {
  TransferOwnershipRequestSchema,
  UpdateMemberRoleRequestSchema,
} from './members.schema.js';

describe('UpdateMemberRoleRequestSchema', () => {
  it('accepts admin and member', () => {
    expect(UpdateMemberRoleRequestSchema.parse({ role: 'admin' })).toEqual({
      role: 'admin',
    });
    expect(UpdateMemberRoleRequestSchema.parse({ role: 'member' })).toEqual({
      role: 'member',
    });
  });

  it('rejects owner: the Owner changes only by transferring ownership', () => {
    const result = UpdateMemberRoleRequestSchema.safeParse({ role: 'owner' });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({
      path: ['role'],
      code: 'invalid_value',
    });
  });
});

describe('TransferOwnershipRequestSchema', () => {
  it('requires a UUID', () => {
    expect(
      TransferOwnershipRequestSchema.safeParse({ userId: 'ann' }).success,
    ).toBe(false);
    expect(
      TransferOwnershipRequestSchema.safeParse({
        userId: '0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b',
      }).success,
    ).toBe(true);
  });
});
