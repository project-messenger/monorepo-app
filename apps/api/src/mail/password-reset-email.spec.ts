import { passwordResetEmail } from './password-reset-email.js';

describe('passwordResetEmail', () => {
  const params = {
    to: 'ann@example.test',
    link: 'http://localhost:3000/reset-password?token=abc',
    ttlMinutes: 60,
  };

  it('gives the link and how long it lives, in both versions', () => {
    const email = passwordResetEmail(params);

    expect(email.to).toBe('ann@example.test');
    expect(email.subject).toBe('Сброс пароля');
    for (const body of [email.text, email.html]) {
      expect(body).toContain('http://localhost:3000/reset-password?token=abc');
      expect(body).toContain('60 минут');
      expect(body).toContain('не просили сбросить пароль');
    }
  });

  it('escapes the link in HTML', () => {
    const email = passwordResetEmail({
      ...params,
      link: 'http://localhost:3000/reset-password?a=1&token="x"',
    });

    expect(email.html).toContain(
      'href="http://localhost:3000/reset-password?a=1&amp;token=&quot;x&quot;"',
    );
  });
});
