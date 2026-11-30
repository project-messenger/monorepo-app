import { ConfigService } from '@nestjs/config';
import { envSchema, type Env } from '../config/env.schema.js';
import { MailService } from './mail.service.js';

// Delivery to a real SMTP server (Mailpit): test/mail.e2e-spec.ts.
describe('MailService', () => {
  it('rejects when nothing listens on the SMTP port', async () => {
    // Values passed to the constructor win over process.env and the .env file.
    // Port 1 is reserved and closed, so the connection is refused at once.
    const config = new ConfigService<Env, true>(
      envSchema.parse({ SMTP_HOST: '127.0.0.1', SMTP_PORT: '1' }),
    );
    const mail = new MailService(config);

    await expect(
      mail.send({
        to: 'someone@example.test',
        subject: 'Hello',
        text: 'Hello',
        html: '<p>Hello</p>',
      }),
    ).rejects.toThrow(/ECONNREFUSED/);

    mail.onModuleDestroy();
  });
});
