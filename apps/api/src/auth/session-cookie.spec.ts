import { sessionCookieName } from './session-cookie.js';

describe('sessionCookieName', () => {
  it('keeps the __Host- prefix for a frontend on HTTPS', () => {
    expect(sessionCookieName('https://app.example.com')).toBe('__Host-sid');
  });

  it('drops the prefix for a frontend on plain HTTP, which Safari needs', () => {
    expect(sessionCookieName('http://localhost:3000')).toBe('sid');
    expect(sessionCookieName('http://192.168.1.10:3000')).toBe('sid');
  });
});
