import type { Database } from '../src/database/database.js';

/** One statement a service ran: how it started and every call after that. */
export interface FakeQuery {
  /** `select`, `insert`, `update` or `delete`. */
  kind: string;
  /** The first argument of each call, by method: `set`, `values`, … */
  args: Record<string, unknown>;
}

/**
 * A stand-in for Drizzle in unit specs of services. Each statement
 * (`db.select().from().where()…`, `tx.update().set()…`) resolves to the next
 * answer of `answers`, in the order the service awaits them, and is recorded
 * in `queries`. `transaction(run, options)` just runs `run` with the same
 * object and records its options in `transactions`.
 *
 * What the SQL itself does (WHERE, locks, unique indexes) is not here: e2e
 * tests in test/ check it against real PostgreSQL. A spec checks what the
 * service does with the rows it gets, and what it writes.
 */
export type TableAnswer = unknown[] | (() => unknown[]);

export function fakeDatabase(
  answers: unknown[][],
  tableAnswers: ReadonlyMap<unknown, TableAnswer> = new Map(),
) {
  const queries: FakeQuery[] = [];
  const transactions: Record<string, string>[] = [];

  function statement(
    kind: string,
    initialArgs: Record<string, unknown> = {},
  ): object {
    const query: FakeQuery = { kind, args: { ...initialArgs } };
    queries.push(query);
    let answer: Promise<unknown[]> | undefined;
    const chain: object = new Proxy(
      {},
      {
        get(_target, method) {
          // `await` reads `then`: that is where the statement "runs".
          if (method === 'then') {
            answer ??= nextAnswer(kind, query);
            return answer.then.bind(answer);
          }
          return (first: unknown) => {
            query.args[String(method)] = first;
            return chain;
          };
        },
      },
    );
    return chain;
  }

  function nextAnswer(kind: string, query: FakeQuery): Promise<unknown[]> {
    // A table with a fixed answer (e.g. an aggregate side table in a spec
    // about another domain) does not consume the shared `answers` queue.
    if (query.args.from !== undefined && tableAnswers.has(query.args.from)) {
      const answer = tableAnswers.get(query.args.from);
      return Promise.resolve(
        typeof answer === 'function' ? answer() : (answer ?? []),
      );
    }
    const next = answers.shift();
    if (!next) {
      return Promise.reject(
        new Error(`fakeDatabase: no answer left for a ${kind}`),
      );
    }
    return Promise.resolve(next);
  }

  interface FakeDb {
    select(fields?: unknown): object;
    selectDistinct(fields?: unknown): object;
    selectDistinctOn(): object;
    insert(): object;
    update(): object;
    delete(): object;
    execute(query: unknown): Promise<unknown[]>;
    transaction<T>(
      run: (tx: FakeDb) => Promise<T>,
      options?: Record<string, string>,
    ): Promise<T>;
  }

  const db: FakeDb = {
    select: (fields?: unknown) =>
      statement('select', fields === undefined ? {} : { select: fields }),
    selectDistinct: (fields?: unknown) =>
      statement('select', fields === undefined ? {} : { select: fields }),
    selectDistinctOn: () => statement('select'),
    insert: () => statement('insert'),
    update: () => statement('update'),
    delete: () => statement('delete'),
    execute: (query: unknown) => {
      queries.push({ kind: 'execute', args: { query } });
      return Promise.resolve([]);
    },
    transaction: <T>(
      run: (tx: FakeDb) => Promise<T>,
      options?: Record<string, string>,
    ) => {
      transactions.push(options ?? {});
      return run(db);
    },
  };
  return { db: db as unknown as Database, queries, transactions };
}
