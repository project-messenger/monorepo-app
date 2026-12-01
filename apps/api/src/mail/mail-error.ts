/**
 * What of a failed `MailService.send()` may go to a log. Never `message` or
 * `stack`: nodemailer appends the SMTP server's answer to `message`, and a
 * server that refuses a recipient usually repeats the address
 * ("550 5.1.1 <ann@example.com>: Recipient address rejected").
 *
 * nodemailer's own fields say what failed without that text: `code`
 * (ECONNECTION, EAUTH, EENVELOPE…), `responseCode` (550) and `command`
 * (RCPT TO). https://nodemailer.com/usage/#error-handling
 */
export function describeMailError(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  const parts = (['code', 'responseCode', 'command'] as const).flatMap(
    (field) => {
      const value: unknown = Reflect.get(error, field);
      return typeof value === 'string' || typeof value === 'number'
        ? [`${field}=${value}`]
        : [];
    },
  );
  // A plain Error from our code has none of them: its class still helps.
  return parts.length > 0 ? parts.join(' ') : error.name;
}
