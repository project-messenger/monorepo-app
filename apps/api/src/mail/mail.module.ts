import { Module } from '@nestjs/common';
import { MailService } from './mail.service.js';

/**
 * Outgoing email. Import it into the module whose service sends mail (e.g. the
 * invitations of KAN-79) and inject `MailService`.
 */
@Module({
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
