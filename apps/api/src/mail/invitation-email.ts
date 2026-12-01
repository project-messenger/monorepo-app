import type { Email } from './mail.service.js';

export interface InvitationEmailParams {
  to: string;
  inviterName: string;
  workspaceName: string;
  role: 'admin' | 'member';
  /** The page that accepts the invitation; the caller builds it with the token. */
  link: string;
}

const roleNames: Record<InvitationEmailParams['role'], string> = {
  admin: 'администратор',
  member: 'участник',
};

/**
 * The email an invitee gets (KAN-74): who invites, to which workspace, with
 * which role, and the link. The names come from users, so the HTML version
 * escapes them: a workspace called `<a href=…>` must not become a link.
 */
export function invitationEmail(params: InvitationEmailParams): Email {
  const { to, inviterName, workspaceName, link } = params;
  const role = roleNames[params.role];

  const text = [
    `${inviterName} приглашает вас в пространство «${workspaceName}».`,
    `Роль: ${role}.`,
    '',
    `Принять приглашение: ${link}`,
    '',
    'Если вы не ждали этого письма, просто проигнорируйте его.',
  ].join('\n');

  const html = [
    `<p>${escapeHtml(inviterName)} приглашает вас в пространство «${escapeHtml(workspaceName)}».</p>`,
    `<p>Роль: ${role}.</p>`,
    `<p><a href="${escapeHtml(link)}">Принять приглашение</a></p>`,
    '<p>Если вы не ждали этого письма, просто проигнорируйте его.</p>',
  ].join('\n');

  return {
    to,
    subject: `${inviterName} приглашает вас в «${workspaceName}»`,
    text,
    html,
  };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
