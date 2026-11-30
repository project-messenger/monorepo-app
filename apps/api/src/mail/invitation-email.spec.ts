import { invitationEmail } from './invitation-email.js';

describe('invitationEmail', () => {
  const params = {
    to: 'invitee@example.test',
    inviterName: 'Ann',
    workspaceName: 'Team',
    role: 'admin' as const,
    link: 'http://localhost:3000/invite/abc',
  };

  it('says who invites, where, with which role, and gives the link', () => {
    const email = invitationEmail(params);

    expect(email.to).toBe('invitee@example.test');
    expect(email.subject).toBe('Ann приглашает вас в «Team»');
    for (const body of [email.text, email.html]) {
      expect(body).toContain('Ann приглашает вас в пространство «Team»');
      expect(body).toContain('Роль: администратор.');
      expect(body).toContain('http://localhost:3000/invite/abc');
    }
  });

  it('names the member role', () => {
    expect(invitationEmail({ ...params, role: 'member' }).text).toContain(
      'Роль: участник.',
    );
  });

  it('escapes user-written names in HTML, not in plain text', () => {
    const email = invitationEmail({
      ...params,
      inviterName: 'Tom & "Jerry"',
      workspaceName: '<a href="https://evil.example">Team</a>',
    });

    expect(email.html).toContain('Tom &amp; &quot;Jerry&quot;');
    expect(email.html).toContain(
      '&lt;a href=&quot;https://evil.example&quot;&gt;Team&lt;/a&gt;',
    );
    expect(email.html).not.toContain('evil.example">');
    expect(email.text).toContain('<a href="https://evil.example">Team</a>');
  });
});
