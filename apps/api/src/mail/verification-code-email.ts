import type { Email } from './mail.service.js';

/**
 * The email with the sign-up code (ADR-0017). No user-written values: the
 * name of an unverified account may have been typed by someone else (a
 * re-registration overwrites it), so it must not reach the owner's inbox.
 */
export function verificationCodeEmail(params: {
  to: string;
  code: string;
  ttlMinutes: number;
}): Email {
  const { to, code, ttlMinutes } = params;

  const text = [
    `Ваш код подтверждения: ${code}`,
    '',
    `Код действует ${ttlMinutes} минут. Никому его не сообщайте.`,
    '',
    'Если вы не регистрировались, просто проигнорируйте это письмо.',
  ].join('\n');

  const html = [
    `<p>Ваш код подтверждения: <strong>${code}</strong></p>`,
    `<p>Код действует ${ttlMinutes} минут. Никому его не сообщайте.</p>`,
    '<p>Если вы не регистрировались, просто проигнорируйте это письмо.</p>',
  ].join('\n');

  return { to, subject: `Код подтверждения: ${code}`, text, html };
}
