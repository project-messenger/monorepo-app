import { InvitationTokenSchema } from './invitations.schema.js';
import {
  generateInvitationToken,
  hashInvitationToken,
  invitationLink,
} from './invitation-token.js';

describe('invitation token', () => {
  it('generates a new token every time, in the format of the contract', () => {
    const tokens = new Set(
      Array.from({ length: 100 }, () => generateInvitationToken()),
    );

    expect(tokens.size).toBe(100);
    for (const token of tokens) {
      expect(InvitationTokenSchema.parse(token)).toBe(token);
      expect(token).toHaveLength(43);
    }
  });

  it('hashes a token to the same SHA-256 hex every time', () => {
    const token = generateInvitationToken();

    expect(hashInvitationToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashInvitationToken(token)).toBe(hashInvitationToken(token));
    expect(hashInvitationToken(token)).not.toBe(
      hashInvitationToken(generateInvitationToken()),
    );
  });

  it('builds the link to the frontend page', () => {
    expect(invitationLink('http://localhost:3000', 'abc_-1')).toBe(
      'http://localhost:3000/invite/abc_-1',
    );
  });
});
