/**
 * The session cookie's name for a frontend at `frontendOrigin` (`CORS_ORIGIN`).
 *
 * `__Host-sid` by default: the prefix makes browsers refuse the cookie unless
 * the API host itself set it (Secure, `Path=/`, no `Domain`), so a sibling
 * subdomain can't plant one. But Safari (checked on 27.2) drops `__Host-`
 * cookies from `http://localhost`, though it keeps a plain `Secure` one;
 * Chrome and Firefox keep both. A frontend on plain HTTP means local
 * development, so there the cookie is `sid`, still `Secure` and `HttpOnly`.
 * Browsers keep a `Secure` cookie over HTTP only on `localhost`, so a frontend
 * at another HTTP address (a LAN IP) can't sign in; it needs HTTPS.
 * Production runs on HTTPS and keeps `__Host-sid` (ADR-0013).
 */
export function sessionCookieName(frontendOrigin: string): string {
  return new URL(frontendOrigin).protocol === 'http:' ? 'sid' : '__Host-sid';
}
