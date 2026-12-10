import { API_URL } from "@/shared/config";

/**
 * Ошибка ответа бэкенда (статус не 2xx). В хуках Orval она попадает в `error`:
 * `error.status` — HTTP-код, `error.body` — тело ответа (ErrorResponse и т. п.).
 */
export class ApiError<TBody = unknown> extends Error {
  readonly status: number;
  readonly body: TBody;

  /** `message` — например `GET /api/auth/me → 401`: в логах и Sentry видно, какой запрос упал. */
  constructor(status: number, body: TBody, message = `API ${status}`) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

/**
 * Orval подставляет этот тип в TError сгенерированных хуков:
 * `ErrorType<ErrorResponse>` вместо голого `ErrorResponse`.
 * Имя `ErrorType` обязательно — Orval ищет его в файле мутатора.
 *
 * Тело может оказаться не тем, что описано в Swagger: текст (502 от прокси)
 * или пусто (`undefined`). Поэтому в типе есть `string | undefined` —
 * TypeScript заставит проверить `typeof error.body === "object"`, прежде
 * чем читать поля.
 */
export type ErrorType<TBody> = ApiError<TBody | string | undefined>;

/**
 * Мутатор Orval: через него идут все запросы сгенерированных хуков.
 * - добавляет адрес бэкенда (`url` приходит как `/api/...`);
 * - отправляет cookie сессии (`credentials: "include"`, бэкенд на другом порту);
 * - на не-2xx бросает ApiError — так TanStack Query кладёт его в `error`;
 * - на 2xx возвращает само тело, без обёртки `{ data, status }`.
 */
export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_URL}${url}`, {
    ...init,
    credentials: "include",
  });
  const body = await readBody(response);

  if (!response.ok) {
    const method = init?.method ?? "GET";
    // JSON `null` в теле ошибки → undefined: в типе ErrorType нет null, и проверка
    // `typeof error.body === "object"` из доки не пропустит null к оператору `in`.
    throw new ApiError(
      response.status,
      body ?? undefined,
      `${method} ${url} → ${response.status}`,
    );
  }
  return body as T;
}

/** 204 и пустое тело → undefined; JSON → объект; иначе — текст как есть. */
async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
