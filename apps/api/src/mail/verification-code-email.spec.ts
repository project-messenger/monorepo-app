import { accountExistsEmail } from './account-exists-email.js';
import { verificationCodeEmail } from './verification-code-email.js';

describe('verificationCodeEmail', () => {
  it('gives the code and how long it lives, in both versions', () => {
    const email = verificationCodeEmail({
      to: 'ann@example.test',
      code: '004217',
      ttlMinutes: 15,
    });

    expect(email.to).toBe('ann@example.test');
    // In the subject too: the code shows in the notification without
    // opening the email.
    expect(email.subject).toContain('004217');
    for (const body of [email.text, email.html]) {
      expect(body).toContain('004217');
      expect(body).toContain('15 минут');
    }
  });
});

describe('accountExistsEmail', () => {
  it('tells the owner to sign in and contains no code', () => {
    const email = accountExistsEmail({ to: 'ann@example.test' });

    expect(email.to).toBe('ann@example.test');
    for (const body of [email.text, email.html]) {
      expect(body).toContain('у вас уже есть аккаунт');
      expect(body).not.toMatch(/\d{6}/);
    }
  });
});
