/**
 * The session cookie's name for a frontend at `frontendOrigin` (`CORS_ORIGIN`):
 * `__Host-sid` on HTTPS, `sid` on plain HTTP (local development), because
 * Safari drops `__Host-` cookies from `http://localhost`. Why — ADR-0013.
 */
export function sessionCookieName(frontendOrigin: string): string {
  return new URL(frontendOrigin).protocol === 'http:' ? 'sid' : '__Host-sid';
}
