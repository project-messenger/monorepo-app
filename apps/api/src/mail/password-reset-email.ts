import { escapeHtml } from './escape-html.js';
import type { Email } from './mail.service.js';

/**
 * The email with the password reset link (KAN-89). No user-written values:
 * anyone can ask for a reset of any address, so only the link and its
 * lifetime go in.
 */
export function passwordResetEmail(params: {
  to: string;
  /** The frontend page with `?token=…`, from @nestjs/authentication. */
  link: string;
  ttlMinutes: number;
}): Email {
  const { to, link, ttlMinutes } = params;

  const text = [
    'Чтобы задать новый пароль, откройте ссылку:',
    link,
    '',
    `Ссылка действует ${ttlMinutes} минут и работает один раз. После смены пароля вы выйдете из аккаунта на всех устройствах.`,
    '',
    'Если вы не просили сбросить пароль, просто проигнорируйте это письмо: пароль останется прежним.',
  ].join('\n');

  const html = [
    `<p><a href="${escapeHtml(link)}">Задать новый пароль</a></p>`,
    `<p>Ссылка действует ${ttlMinutes} минут и работает один раз. После смены пароля вы выйдете из аккаунта на всех устройствах.</p>`,
    '<p>Если вы не просили сбросить пароль, просто проигнорируйте это письмо: пароль останется прежним.</p>',
  ].join('\n');

  return { to, subject: 'Сброс пароля', text, html };
}
