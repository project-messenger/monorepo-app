import type { Email } from './mail.service.js';

/**
 * Sent instead of a code when someone registers with an address that already
 * has a verified account (ADR-0017). The response to the request stays the
 * same, so only the owner of the inbox learns that the address is taken.
 */
export function accountExistsEmail(params: { to: string }): Email {
  const text = [
    'Кто-то попытался зарегистрироваться с этим адресом, но у вас уже есть аккаунт.',
    '',
    'Если это были вы — просто войдите со своим паролем.',
    'Если нет — ничего делать не нужно: ваш аккаунт не изменился.',
  ].join('\n');

  const html = [
    '<p>Кто-то попытался зарегистрироваться с этим адресом, но у вас уже есть аккаунт.</p>',
    '<p>Если это были вы — просто войдите со своим паролем.</p>',
    '<p>Если нет — ничего делать не нужно: ваш аккаунт не изменился.</p>',
  ].join('\n');

  return { to: params.to, subject: 'У вас уже есть аккаунт', text, html };
}
