import { describeMailError } from './mail-error.js';

describe('describeMailError', () => {
  // The shape nodemailer gives a refused recipient (smtp-connection
  // `_formatError`): the server's answer, address included, is in `message`.
  function refusedRecipient() {
    const response =
      '550 5.1.1 <ann@example.com>: Recipient address rejected: User unknown';
    return Object.assign(new Error(`Recipient command failed: ${response}`), {
      code: 'EENVELOPE',
      response,
      responseCode: 550,
      command: 'RCPT TO',
    });
  }

  it('keeps code, responseCode and command', () => {
    expect(describeMailError(refusedRecipient())).toBe(
      'code=EENVELOPE responseCode=550 command=RCPT TO',
    );
  });

  it('never returns the message, so the address stays out of logs', () => {
    expect(describeMailError(refusedRecipient())).not.toContain(
      'ann@example.com',
    );
  });

  it('names the class of an error without those fields', () => {
    expect(describeMailError(new TypeError('ann@example.com'))).toBe(
      'TypeError',
    );
  });

  it('describes something that is not an Error', () => {
    expect(describeMailError('ann@example.com')).toBe('unknown error');
  });
});
