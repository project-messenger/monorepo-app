// A minimal socket.io client for e2e tests, on Node's built-in WebSocket
// (it can send the Cookie and Origin headers a browser sends). Enough to
// connect, see a refusal and see the server close the socket; events are
// added when a test needs them. The protocol:
// https://socket.io/docs/v4/socket-io-protocol/ (packets inside Engine.IO
// "message" packets, https://socket.io/docs/v4/engine-io-protocol/).
// socket.io-client is not a dependency of the project (a dependency needs
// the team's approval).

export interface SocketHeaders {
  cookie?: string;
  origin?: string;
}

export interface TestSocket {
  /** Resolves when the server closes the socket. */
  readonly closed: Promise<void>;
  readonly isClosed: () => boolean;
  close(): void;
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
  let markClosed!: () => void;
  const closedPromise = new Promise<void>((resolve) => {
    markClosed = () => {
      closed = true;
      resolve();
    };
  });
  const socket: TestSocket = {
    closed: closedPromise,
    isClosed: () => closed,
    close: () => ws.close(),
  };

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
        case '0': // CONNECT
          resolve({ connected: true, socket });
          break;
        case '1': // DISCONNECT from the server
          markClosed();
          ws.close();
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
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(new Error(`The server did not close the socket in ${ms} ms`)),
      ms,
    );
  });
  try {
    await Promise.race([socket.closed, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
