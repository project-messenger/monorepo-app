// Reads what the app sent through Mailpit's SMTP (`pnpm infra:up`, a service
// in CI) back with Mailpit's HTTP API: https://mailpit.axllent.org/docs/api-v1/
// Each test sends to a new address, so old messages never match.
const mailpitApi = `http://127.0.0.1:${process.env.MAILPIT_UI_PORT ?? 8025}/api/v1`;

export interface MailpitMessage {
  Subject: string;
  From: { Name: string; Address: string };
  To: { Address: string }[];
  Text: string;
  HTML: string;
}

interface MailpitSummary {
  ID: string;
  Subject: string;
  Created: string;
}

/**
 * Messages to `to`, newest first, once there are at least `count` of them.
 * Mailpit answers the SMTP client before its search sees the message, so this
 * retries for a moment instead of failing on the first short result.
 */
export async function findMessages(
  to: string,
  count = 1,
): Promise<MailpitSummary[]> {
  const query = encodeURIComponent(`to:"${to}"`);
  for (let attempt = 0; attempt < 20; attempt++) {
    const search = await fetch(`${mailpitApi}/search?query=${query}`);
    const { messages } = (await search.json()) as {
      messages: MailpitSummary[];
    };
    if (messages.length >= count) {
      // As times, not strings: Mailpit drops trailing zeros (`…13.8Z`), so
      // `…13.8Z` would sort after `…13.81Z`.
      return messages.toSorted(
        (a, b) => Date.parse(b.Created) - Date.parse(a.Created),
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`No message to ${to} in Mailpit (expected ${count})`);
}

/** The newest message to `to`, with its body. */
export async function findMessage(to: string): Promise<MailpitMessage> {
  const [newest] = await findMessages(to);
  const message = await fetch(`${mailpitApi}/message/${newest.ID}`);
  return (await message.json()) as MailpitMessage;
}

/**
 * The code from the newest code email to `to`, once `count` emails arrived.
 * It is in the subject (src/mail/verification-code-email.ts).
 */
export async function latestCode(to: string, count = 1): Promise<string> {
  const messages = await findMessages(to, count);
  for (const { Subject } of messages) {
    const code = /^Код подтверждения: (\d{6})$/.exec(Subject)?.[1];
    if (code) return code;
  }
  throw new Error(`No code email to ${to} in Mailpit`);
}

/**
 * How many messages went to `to`. For "no more emails than expected": a
 * message that was not sent can't be waited for, so it waits a little first.
 * To wait for an email that must arrive, use `findMessages(to, count)`.
 */
export async function countMessages(to: string): Promise<number> {
  await new Promise((resolve) => setTimeout(resolve, 300));
  const query = encodeURIComponent(`to:"${to}"`);
  const search = await fetch(`${mailpitApi}/search?query=${query}`);
  const { messages } = (await search.json()) as { messages: unknown[] };
  return messages.length;
}
