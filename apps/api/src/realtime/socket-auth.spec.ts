import type { WsAuthenticator } from '@nestjs/authentication';
import { authenticateHandshake } from './socket-auth.js';
import type { AppSocket } from './socket.types.js';

// The package is mocked: what it does with a real cookie is checked in
// test/realtime.e2e-spec.ts. Here — how its answer becomes the result.
describe('authenticateHandshake', () => {
  const socket = {
    handshake: { headers: { cookie: 'sid=token' } },
  } as unknown as Pick<AppSocket, 'handshake'>;

  /** The package's answer: a result, or a close code and `null`. */
  function packageAnswers(answer: { session: unknown } | { close: number }) {
    const authenticateConnection = vi.fn(
      (client: { close: (code?: number) => void }) => {
        if ('close' in answer) {
          client.close(answer.close);
          return Promise.resolve(null);
        }
        return Promise.resolve({ user: {}, session: answer.session });
      },
    );
    return {
      wsAuth: { authenticateConnection } as unknown as WsAuthenticator,
      authenticateConnection,
    };
  }

  it('returns the user and session ids of a live session', async () => {
    const { wsAuth, authenticateConnection } = packageAnswers({
      session: { id: 'session-1', userId: 'user-1' },
    });

    await expect(authenticateHandshake(wsAuth, socket)).resolves.toStrictEqual({
      ok: true,
      data: { userId: 'user-1', sessionId: 'session-1' },
    });
    expect(authenticateConnection).toHaveBeenCalledWith(
      expect.objectContaining({ handshake: socket.handshake }),
    );
  });

  it('is unauthorized when there is no session (close code 1008)', async () => {
    const { wsAuth } = packageAnswers({ close: 1008 });

    await expect(authenticateHandshake(wsAuth, socket)).resolves.toStrictEqual({
      ok: false,
      error: 'unauthorized',
    });
  });

  it('is unavailable when the session could not be checked (close code 1011)', async () => {
    const { wsAuth } = packageAnswers({ close: 1011 });

    await expect(authenticateHandshake(wsAuth, socket)).resolves.toStrictEqual({
      ok: false,
      error: 'unavailable',
    });
  });

  it('is unauthorized when the result has no session record', async () => {
    const { wsAuth } = packageAnswers({ session: undefined });

    await expect(authenticateHandshake(wsAuth, socket)).resolves.toStrictEqual({
      ok: false,
      error: 'unauthorized',
    });
  });
});
