import { randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { AppModule } from './../src/app.module.js';
import { invitationEmail } from './../src/mail/invitation-email.js';
import { MailModule } from './../src/mail/mail.module.js';
import { MailService } from './../src/mail/mail.service.js';

// Sends through the real SMTP of Mailpit (`pnpm infra:up`, a service in CI) and
// reads the message back with Mailpit's HTTP API:
// https://mailpit.axllent.org/docs/api-v1/
const mailpitApi = `http://127.0.0.1:${process.env.MAILPIT_UI_PORT ?? 8025}/api/v1`;

interface MailpitMessage {
  Subject: string;
  From: { Name: string; Address: string };
  To: { Address: string }[];
  Text: string;
  HTML: string;
}

// Each test sends to a new address, so old messages in Mailpit never match.
async function findMessage(to: string): Promise<MailpitMessage> {
  const query = encodeURIComponent(`to:"${to}"`);
  // Mailpit answers the SMTP client before its search sees the message, so
  // retry for a moment instead of failing on the first empty result.
  for (let attempt = 0; attempt < 20; attempt++) {
    const search = await fetch(`${mailpitApi}/search?query=${query}`);
    const { messages } = (await search.json()) as {
      messages: { ID: string }[];
    };
    if (messages.length > 0) {
      const message = await fetch(`${mailpitApi}/message/${messages[0].ID}`);
      return (await message.json()) as MailpitMessage;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`No message to ${to} in Mailpit`);
}

describe('Mail (e2e)', () => {
  let moduleFixture: TestingModule;

  beforeEach(async () => {
    // AppModule brings the same ConfigModule and .env as the running app.
    moduleFixture = await Test.createTestingModule({
      imports: [AppModule, MailModule],
    }).compile();
  });

  afterEach(async () => {
    await moduleFixture.close();
  });

  it('delivers the invitation email to Mailpit', async () => {
    const to = `invitee-${randomUUID()}@example.test`;

    await moduleFixture.get(MailService).send(
      invitationEmail({
        to,
        inviterName: 'Ann',
        workspaceName: 'Team <Alpha>',
        role: 'member',
        link: 'http://localhost:3000/invite/test-token',
      }),
    );

    const message = await findMessage(to);
    expect(message.Subject).toBe('Ann приглашает вас в «Team <Alpha>»');
    expect(message.From).toEqual({
      Name: 'Messenger',
      Address: 'noreply@messenger.test',
    });
    expect(message.To).toEqual([expect.objectContaining({ Address: to })]);
    expect(message.Text).toContain('Роль: участник.');
    expect(message.HTML).toContain('«Team &lt;Alpha&gt;»');
    expect(message.HTML).toContain(
      'href="http://localhost:3000/invite/test-token"',
    );
  });
});
