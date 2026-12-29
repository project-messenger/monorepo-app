import { randomUUID } from 'node:crypto';

// E2E suites run in parallel and share one Redis. fetchSockets() talks to
// every subscriber on the adapter's key, so each worker gets its own prefix:
// the two instances inside a suite still talk to each other, while other
// suites' apps neither answer nor delay its requests.
process.env.REDIS_SOCKET_IO_KEY = `socket.io-e2e-${randomUUID()}`;
