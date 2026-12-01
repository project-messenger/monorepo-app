import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport } from 'nodemailer';
import type { Env } from '../config/env.schema.js';

/** One email: plain text for mail clients without HTML, and the HTML version. */
export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/**
 * Sends email over SMTP with nodemailer (ADR-0015). The code is the same
 * everywhere; only the SMTP_* variables change: Mailpit locally, a real SMTP
 * server on a stand.
 *
 * `send()` rejects when the server is unreachable or refuses the message. The
 * caller decides what that means for its request: see ADR-0015.
 */
@Injectable()
export class MailService implements OnModuleDestroy {
  private readonly transporter: ReturnType<typeof createSmtpTransport>;

  constructor(config: ConfigService<Env, true>) {
    this.transporter = createSmtpTransport(config);
  }

  async send(email: Email): Promise<void> {
    await this.transporter.sendMail(email);
  }

  onModuleDestroy() {
    this.transporter.close();
  }
}

// Creating the transporter does not connect: nodemailer opens a connection for
// each message. So the app starts without a running SMTP server, like it does
// without PostgreSQL until the first query.
function createSmtpTransport(config: ConfigService<Env, true>) {
  const user = config.get('SMTP_USER', { infer: true });
  const pass = config.get('SMTP_PASSWORD', { infer: true });

  return createTransport(
    {
      host: config.get('SMTP_HOST', { infer: true }),
      port: config.get('SMTP_PORT', { infer: true }),
      secure: config.get('SMTP_SECURE', { infer: true }),
      // envSchema allows both or neither.
      auth: user && pass ? { user, pass } : undefined,
      // With a login, refuse to send unless the connection is encrypted.
      // Otherwise nodemailer uses STARTTLS only when the server offers it, and
      // anyone on the network path who strips that offer reads the password.
      // No effect with SMTP_SECURE=true (TLS from the start) or without a login
      // (local Mailpit offers no TLS).
      requireTLS: Boolean(user && pass),
      // nodemailer waits up to 2 minutes for a connection by default; a request
      // that sends mail would hang that long when the server is down.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    },
    { from: config.get('MAIL_FROM', { infer: true }) },
  );
}
