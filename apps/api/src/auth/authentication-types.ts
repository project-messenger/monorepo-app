import type { PublicUser } from '../users/users.service.js';

// Tells @nestjs/authentication what a signed-in user is, so `@CurrentUser()`
// and `AuthenticationContext.user` are typed. Declared once per app.
declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: PublicUser;
  }
}
