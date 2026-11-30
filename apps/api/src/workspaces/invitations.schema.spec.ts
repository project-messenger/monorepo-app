import {
  CreateInvitationRequestSchema,
  InvitationEmailStatusSchema,
  InvitationTokenSchema,
  RegisterByInvitationRequestSchema,
} from './invitations.schema.js';

describe('CreateInvitationRequestSchema', () => {
  it('normalizes the email like registration does', () => {
    expect(
      CreateInvitationRequestSchema.parse({
        email: '  Ann@Example.COM ',
        role: 'member',
      }),
    ).toEqual({ email: 'ann@example.com', role: 'member' });
  });

  it('rejects an invalid email', () => {
    const result = CreateInvitationRequestSchema.safeParse({
      email: 'ann',
      role: 'member',
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['email']);
  });

  it('rejects role owner: nobody is invited as the Owner', () => {
    expect(
      CreateInvitationRequestSchema.safeParse({
        email: 'ann@example.com',
        role: 'owner',
      }).success,
    ).toBe(false);
  });
});

describe('RegisterByInvitationRequestSchema', () => {
  it('has no email: it comes from the invitation', () => {
    expect(
      RegisterByInvitationRequestSchema.parse({
        name: 'Ann',
        password: 'correct horse battery',
        email: 'other@example.com',
      }),
    ).toEqual({ name: 'Ann', password: 'correct horse battery' });
  });

  it('checks the password like registration does', () => {
    expect(
      RegisterByInvitationRequestSchema.safeParse({
        name: 'Ann',
        password: 'short',
      }).success,
    ).toBe(false);
  });
});

describe('InvitationTokenSchema', () => {
  it('rejects a token that is too short', () => {
    expect(InvitationTokenSchema.safeParse('abc').success).toBe(false);
    expect(InvitationTokenSchema.safeParse('a'.repeat(32)).success).toBe(true);
  });

  it('accepts base64url', () => {
    expect(
      InvitationTokenSchema.safeParse('q8Zr3vT1xLmN5pW7yB2c-D4f_G6hJ9kS0a')
        .success,
    ).toBe(true);
  });

  // The client puts the token into the path as is: these would break the URL.
  it.each(['/', '?', '#', '+', '=', '.', '%', ' '])(
    'rejects a token with %j',
    (char) => {
      expect(
        InvitationTokenSchema.safeParse(`${'a'.repeat(20)}${char}b`).success,
      ).toBe(false);
    },
  );
});

describe('InvitationEmailStatusSchema', () => {
  it('has no pending: that word belongs to the invitation, not to its email', () => {
    expect(InvitationEmailStatusSchema.options).toEqual([
      'sending',
      'sent',
      'failed',
    ]);
    expect(InvitationEmailStatusSchema.safeParse('pending').success).toBe(
      false,
    );
  });
});
