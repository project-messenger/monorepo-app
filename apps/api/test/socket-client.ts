// A minimal socket.io client for e2e tests, on Node's built-in WebSocket
// (it can send the Cookie and Origin headers a browser sends). Enough to
// connect, see a refusal, see the server close the socket, send an event
// with an ack and see the events the server sends. The protocol:
// https://socket.io/docs/v4/socket-io-protocol/ (packets inside Engine.IO
// "message" packets, https://socket.io/docs/v4/engine-io-protocol/).
// socket.io-client is not a dependency of the project (a dependency needs
// the team's approval).

export interface SocketHeaders {
  cookie?: string;
  origin?: string;
}

export interface TestSocket {
  /** The socket id the server gave it (socket.io's `socket.id`). */
  readonly id: string;
  /** Resolves when the server closes the socket. */
  readonly closed: Promise<void>;
  readonly isClosed: () => boolean;
  close(): void;
  /**
   * Sends `event` with `payload` and resolves with the server's ack, like
   * `socket.emitWithAck()` of socket.io-client. Fails after `ms`.
   */
  emitWithAck(event: string, payload: unknown, ms?: number): Promise<unknown>;
  /** Sends `event` without waiting for an ack. */
  emit(event: string, payload: unknown): void;
  /** Every `event` the server has sent so far, in order. */
  received(event: string): unknown[];
  /**
   * Resolves with the `count`-th `event` from the server (1: the first),
   * at once if it has come already. Fails after `ms`.
   */
  waitFor(event: string, count?: number, ms?: number): Promise<unknown>;
}

export type ConnectResult =
  | { connected: true; socket: TestSocket }
  /** `connect_error`: its message, as the browser client gets it. */
  | { connected: false; error: string };

/** Connects to the default namespace `/` of the app on `port`. */
export function connectSocket(
  port: number,
  headers: SocketHeaders,
): Promise<ConnectResult> {
  const url = `ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`;
  const ws = new WebSocket(url, {
    headers: Object.fromEntries(
      Object.entries(headers).filter(([, value]) => value !== undefined),
    ),
  });
  let closed = false;
  let id = '';
  let markClosed!: () => void;
  const closedPromise = new Promise<void>((resolve) => {
    markClosed = () => {
      closed = true;
      resolve();
    };
  });
  // Events from the server by name, and who waits for them.
  const events = new Map<string, unknown[]>();
  const waiting: { event: string; count: number; resolve: () => void }[] = [];
  // Acks by packet id.
  const acks = new Map<number, (answer: unknown) => void>();
  let nextAckId = 0;

  function received(event: string): unknown[] {
    return events.get(event) ?? [];
  }

  const socket: TestSocket = {
    get id() {
      return id;
    },
    closed: closedPromise,
    isClosed: () => closed,
    close: () => ws.close(),
    emitWithAck(event, payload, ms = 2000) {
      const id = nextAckId++;
      const answer = new Promise<unknown>((resolve) => acks.set(id, resolve));
      ws.send(`42${id}${JSON.stringify([event, payload])}`);
      return withTimeout(answer, ms, `No ack to "${event}" in ${ms} ms`);
    },
    emit(event, payload) {
      ws.send(`42${JSON.stringify([event, payload])}`);
    },
    received,
    async waitFor(event, count = 1, ms = 2000) {
      if (received(event).length < count) {
        const came = new Promise<void>((resolve) =>
          waiting.push({ event, count, resolve }),
        );
        await withTimeout(came, ms, `No "${event}" #${count} in ${ms} ms`);
      }
      return received(event)[count - 1];
    },
  };

  // `2["name",data]` (EVENT) or `3<id>[answer]` (ACK), after the `4` of
  // Engine.IO. Ids are digits right before the JSON array.
  function handleEvent(packet: string): void {
    const json = packet.slice(packet.indexOf('['));
    const [event, data] = JSON.parse(json) as [string, unknown];
    events.set(event, [...received(event), data]);
    const done = waiting.filter(
      (waiter) =>
        waiter.event === event && received(event).length >= waiter.count,
    );
    for (const waiter of done) {
      waiting.splice(waiting.indexOf(waiter), 1);
      waiter.resolve();
    }
  }

  function handleAck(packet: string): void {
    const start = packet.indexOf('[');
    const id = Number(packet.slice(1, start));
    const [answer] = JSON.parse(packet.slice(start)) as [unknown];
    acks.get(id)?.(answer);
    acks.delete(id);
  }

  return new Promise<ConnectResult>((resolve, reject) => {
    ws.addEventListener('error', () =>
      reject(new Error(`WebSocket to ${url} failed`)),
    );
    ws.addEventListener('close', () => {
      markClosed();
      // Closed before CONNECT or CONNECT_ERROR: fail at once instead of at
      // the test timeout (a settled promise ignores this).
      reject(new Error(`WebSocket to ${url} closed before the handshake`));
    });
    ws.addEventListener('message', (event: MessageEvent<string>) => {
      const packet = event.data;
      switch (packet[0]) {
        case '0': // Engine.IO open: ask socket.io for namespace `/`.
          ws.send('40');
          break;
        case '2': // Engine.IO ping: answer, or the server drops us.
          ws.send('3');
          break;
        case '4':
          handleSocketIo(packet.slice(1));
          break;
      }
    });

    function handleSocketIo(packet: string): void {
      switch (packet[0]) {
        case '0': {
          // CONNECT: the namespace answer carries the socket id.
          const { sid } = JSON.parse(packet.slice(1) || '{}') as {
            sid?: string;
          };
          id = sid ?? '';
          resolve({ connected: true, socket });
          break;
        }
        case '1': // DISCONNECT from the server
          markClosed();
          ws.close();
          break;
        case '2': // EVENT
          handleEvent(packet);
          break;
        case '3': // ACK
          handleAck(packet);
          break;
        case '4': {
          // CONNECT_ERROR
          const { message } = JSON.parse(packet.slice(1)) as {
            message: string;
          };
          resolve({ connected: false, error: message });
          ws.close();
          break;
        }
      }
    }
  });
}

/** Resolves when `socket` is closed, fails the test after `ms`. */
export async function expectClosed(
  socket: TestSocket,
  ms = 2000,
): Promise<void> {
  await withTimeout(
    socket.closed,
    ms,
    `The server did not close the socket in ${ms} ms`,
  );
}

async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
