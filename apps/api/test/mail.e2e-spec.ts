import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { AppModule } from './../src/app.module.js';
import { envSchema, type Env } from './../src/config/env.schema.js';
import { invitationEmail } from './../src/mail/invitation-email.js';
import { MailService } from './../src/mail/mail.service.js';
import { findMessage } from './mailpit.js';

// Sends through the real SMTP of Mailpit and reads the message back.
describe('Mail (e2e)', () => {
  let moduleFixture: TestingModule;
  let mail: MailService | undefined;

  beforeEach(async () => {
    // AppModule brings the same ConfigModule and .env as the running app.
    moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
  });

  afterEach(async () => {
    mail?.onModuleDestroy();
    mail = undefined;
    vi.unstubAllEnvs();
    await moduleFixture.close();
  });

  // MailService for the local Mailpit: host, port and sender from the config,
  // but never the SMTP_USER/SMTP_PASSWORD of .env (a developer may keep a real
  // server's login there), only the login a test passes. ConfigService also
  // reads process.env, where ConfigModule copied .env, so unset them there.
  function mailpitService(
    login: Pick<Env, 'SMTP_USER' | 'SMTP_PASSWORD'> = {},
  ) {
    vi.stubEnv('SMTP_USER', undefined);
    vi.stubEnv('SMTP_PASSWORD', undefined);
    const config = moduleFixture.get<ConfigService<Env, true>>(ConfigService);
    mail = new MailService(
      new ConfigService<Env, true>(
        envSchema.parse({
          SMTP_HOST: config.get('SMTP_HOST', { infer: true }),
          SMTP_PORT: config.get('SMTP_PORT', { infer: true }),
          MAIL_FROM: config.get('MAIL_FROM', { infer: true }),
          ...login,
        }),
      ),
    );
    return mail;
  }

  it('delivers the invitation email to Mailpit', async () => {
    const to = `invitee-${randomUUID()}@example.test`;

    await mailpitService().send(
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

  it('refuses to send a password over a connection without TLS', async () => {
    // Mailpit accepts any login but offers no STARTTLS, like a server whose
    // offer was stripped on the way.
    const service = mailpitService({
      SMTP_USER: 'user',
      SMTP_PASSWORD: 'secret',
    });
    const to = `invitee-${randomUUID()}@example.test`;

    await expect(
      service.send({
        to,
        subject: 'Hello',
        text: 'Hello',
        html: '<p>Hello</p>',
      }),
    ).rejects.toThrow(/STARTTLS/);

    await expect(findMessage(to)).rejects.toThrow(/No message/);
  });
});
