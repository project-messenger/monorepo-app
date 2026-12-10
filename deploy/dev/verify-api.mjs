import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { PasswordHasher } from '@nestjs/authentication';
import { envSchema } from './dist/config/env.schema.js';

// Automated clients, not a substitute for another developer's browser acceptance.
// Registration also checks SMTP delivery to the shared Mailpit.
const env = envSchema.parse(process.env);
const base = process.argv[2] ?? 'http://127.0.0.1:3001';
const pool = new pg.Pool({
  host: env.POSTGRES_HOST, port: env.POSTGRES_PORT,
  database: env.POSTGRES_DB, user: env.POSTGRES_USER,
  password: env.POSTGRES_PASSWORD, connectionTimeoutMillis: 5000,
});
const ids = [randomUUID(), randomUUID()];
const registrationEmail = `kan48-register-${randomUUID()}@example.test`;
const sockets = [];
const password = randomUUID();
const headers = { 'Content-Type': 'application/json', Origin: env.CORS_ORIGIN };
const json = (body) => ({ method: 'POST', headers, body: JSON.stringify(body) });
async function connect(cookie) {
  const url = new URL('/socket.io/?EIO=4&transport=websocket', base);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(url, { headers: { Cookie: cookie, Origin: env.CORS_ORIGIN } });
  sockets.push(socket);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket handshake timed out')), 10000);
    const fail = () => { clearTimeout(timer); reject(new Error('WebSocket handshake failed')); };
    socket.addEventListener('error', fail, { once: true });
    socket.addEventListener('message', ({ data }) => {
      if (data.startsWith('0')) socket.send('40');
      if (data === '2') socket.send('3');
      if (data.startsWith('40')) { clearTimeout(timer); resolve(); }
      if (data.startsWith('44')) fail();
    });
  });
  return socket;
}
try {
  const health = await fetch(`${base}/api/health`, { headers });
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('access-control-allow-origin'), env.CORS_ORIGIN);
  const foreign = await fetch(`${base}/api/auth/logout`, {
    method: 'POST', headers: { Origin: 'https://foreign.invalid' },
  });
  assert.equal(foreign.status, 403);
  const registered = await fetch(`${base}/api/auth/register`, json({
    email: registrationEmail, password, name: 'KAN-48 registration probe',
  }));
  assert.equal(registered.status, 202);
  let code;
  for (let attempt = 0; attempt < 20; attempt++) {
    const inbox = await fetch(`http://mailpit:8025/mail/api/v1/search?query=${encodeURIComponent(`to:${registrationEmail}`)}`);
    assert.equal(inbox.status, 200);
    const { messages } = await inbox.json();
    code = messages.map((message) => /^Код подтверждения: (\d{6})$/.exec(message.Subject)?.[1]).find(Boolean);
    if (code) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(code, 'Registration must deliver a verification code through SMTP');
  const verified = await fetch(`${base}/api/auth/verify-email`, json({ email: registrationEmail, password, code }));
  assert.equal(verified.status, 200);
  console.log('PASS: registration, SMTP delivery to Mailpit and email verification');
  const hash = await new PasswordHasher().hash(password);
  const cookies = [];
  for (const id of ids) {
    const email = `kan48-${id}@example.test`;
    await pool.query('INSERT INTO users (id,email,name,password_hash,email_verified_at) VALUES ($1,$2,$3,$4,now())',
      [id, email, 'KAN-48 probe', hash]);
    const login = await fetch(`${base}/api/auth/login`, json({ email, password }));
    assert.equal(login.status, 200);
    const cookie = login.headers.getSetCookie().find((value) => /^(sid|__Host-sid)=/.test(value));
    assert.ok(cookie, 'Login must set a session cookie');
    cookies.push(cookie.split(';')[0]);
    const me = await fetch(`${base}/api/auth/me`, { headers: { ...headers, Cookie: cookies.at(-1) } });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).id, id);
    await connect(cookies.at(-1));
  }
  const disconnected = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Logout did not close WebSocket')), 10000);
    sockets[0].addEventListener('message', ({ data }) => {
      if (data === '41') { clearTimeout(timer); resolve(); }
    });
    sockets[0].addEventListener('close', () => { clearTimeout(timer); resolve(); }, { once: true });
  });
  const logout = await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { ...headers, Cookie: cookies[0] } });
  assert.equal(logout.status, 204);
  await disconnected;
  assert.equal(sockets[1].readyState, WebSocket.OPEN);
  console.log('PASS: HTTP/CORS/CSRF, two independent authenticated clients, real Socket.IO and logout disconnect');
} finally {
  for (const socket of sockets) socket.close();
  // Delete only this run's UUIDs. Foreign keys remove their sessions.
  await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [ids]);
  await pool.query('DELETE FROM users WHERE email = $1', [registrationEmail]);
  await pool.end();
}
