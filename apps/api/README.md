# Бэкенд (`apps/api`)

API командного мессенджера на **NestJS 12** (ESM, Vitest). Порт — `3001`.

Это часть монорепы. Общие команды, порты и устройство проекта — в [корневом README](../../README.md) и
[`docs/architecture.md`](../../docs/architecture.md). Правила для ИИ-агентов — в [AGENTS.md](./AGENTS.md).

## Состояние

Есть `GET /api/health` — проверка, что бэкенд запущен, и вход по email и паролю или через GitHub (см. [«Авторизация»](#авторизация)).
Модуль [`src/health/`](./src/health/) — образец для новых: модуль, контроллер, сервис, тесты. Подключены конфигурация (см.
ниже), префикс `/api` у всех путей, CORS и защита от CSRF для адреса фронтенда и корректная остановка — общие
настройки лежат в [`src/app.setup.ts`](./src/app.setup.ts), их вызывают и `main.ts`, и e2e-тесты. Описание API — Swagger UI на
[`localhost:3001/api/docs`](http://localhost:3001/api/docs) и файл [`openapi.json`](./openapi.json), из которого
фронтенд генерирует клиент ([ADR-0009](../../docs/adr/0009-api-contract-openapi-orval.md)). PostgreSQL подключён
через Drizzle (см. [«База данных»](#база-данных)). Для писем есть `MailService` из
[`src/mail/`](./src/mail/), SMTP ([ADR-0015](../../docs/adr/0015-email-smtp-nodemailer.md)); пока его никто не вызывает. WebSocket — socket.io на том же порту, путь
`/socket.io`, только транспорт `websocket`; между инстансами — через Redis ([`src/realtime/`](./src/realtime/),
[ADR-0018](../../docs/adr/0018-websocket-gateway.md)). Личные и групповые переписки, «Избранное» и каналы проектов — HTTP и события
`message:*` ([`src/conversations/`](./src/conversations/), [ADR-0019](../../docs/adr/0019-direct-messages.md),
[ADR-0025](../../docs/adr/0025-project-channels-and-conversation-kinds.md)). Без Redis API не запускается, как и без PostgreSQL. Открытые решения, которые касаются бэкенда, — в [`docs/adr/`](../../docs/adr/README.md).

`GET /api/ready` — отдельная публичная проверка PostgreSQL (`SELECT 1`) и Redis (`PING`). Успех —
200 `{"status":"ok"}`, отказ или общий таймаут 2 секунды — 503 `{"status":"unavailable"}` без деталей подключения.
Проверка использует короткие отдельные соединения; одновременные запросы разделяют одну проверку.
Она не проверяет схему БД, SMTP, работоспособность каждого обработчика или Redis pub/sub адаптера.
`/api/health` остаётся проверкой HTTP-процесса и отвечает 200 при недоступности зависимостей.

## Переменные окружения

Подготовка корневого `.env` — в [инструкции настройки окружения](../../README.md#настройка-окружения-env).

Бэкенд загружает корневой `.env` через существующий `@nestjs/config`. Абсолютный путь в `src/app.module.ts`
работает и из исходников, и из собранного `dist/`, независимо от текущей папки процесса. Приоритет:

1. Переменные окружения терминала.
2. `.env` в корне репозитория.
3. Значения по умолчанию из схемы.

| Переменная                  | По умолчанию                         | Назначение                                                                                                                                                             |
| --------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                      | `3001`                               | HTTP-порт API                                                                                                                                                          |
| `METRICS_PORT`              | не задан                             | Отдельный HTTP-порт для Prometheus. Без переменной сервер метрик не запускается.                                                                                       |
| `CORS_ORIGIN`               | `http://localhost:3000`              | Адрес фронтенда без пути и завершающего `/`                                                                                                                            |
| `POSTGRES_HOST`             | `127.0.0.1`                          | Адрес PostgreSQL для API на компьютере разработчика                                                                                                                    |
| `POSTGRES_PORT`             | `5432`                               | Опубликованный порт PostgreSQL, общий с Compose                                                                                                                        |
| `POSTGRES_DB`               | `messenger`                          | База PostgreSQL                                                                                                                                                        |
| `POSTGRES_USER`             | `messenger`                          | Пользователь PostgreSQL                                                                                                                                                |
| `POSTGRES_PASSWORD`         | `messenger_local`                    | Открытый пример пароля для локальной базы                                                                                                                              |
| `REDIS_HOST`                | `127.0.0.1`                          | Адрес Redis для API на компьютере разработчика                                                                                                                         |
| `REDIS_PORT`                | `6379`                               | Опубликованный порт Redis, общий с Compose                                                                                                                             |
| `REDIS_DB`                  | `0`                                  | Номер базы Redis, целое неотрицательное число                                                                                                                          |
| `REDIS_SOCKET_IO_KEY`       | `socket.io`                          | Префикс pub/sub-ключей Socket.IO в Redis; общий у инстансов одного приложения, разный у приложений в одном Redis                                                       |
| `SMTP_HOST`                 | `127.0.0.1`                          | Адрес SMTP-сервера; по умолчанию — локальный Mailpit                                                                                                                   |
| `SMTP_PORT`                 | `1025`                               | Порт SMTP; локально совпадает с `MAILPIT_SMTP_PORT`                                                                                                                    |
| `SMTP_SECURE`               | `false`                              | `true` — TLS сразу (порт 465), `false` — STARTTLS, если сервер предлагает                                                                                              |
| `SMTP_USER`                 | —                                    | Логин SMTP; задаётся вместе с `SMTP_PASSWORD` или не задаётся                                                                                                          |
| `SMTP_PASSWORD`             | —                                    | Пароль SMTP; секрет, в `.env.example` не пишется                                                                                                                       |
| `MAIL_FROM`                 | `Messenger <noreply@messenger.test>` | Отправитель всех писем                                                                                                                                                 |
| `RATE_LIMIT_ENABLED`        | `true`                               | Ограничение частоты публичных запросов авторизации; `false` — полностью выключено (без Redis и заголовков)                                                             |
| `TRUST_PROXY`               | `0`                                  | Сколько обратных прокси перед API может задавать `X-Forwarded-For` (Express `trust proxy`); `0` — заголовок игнорируется, `1` — доверять ближайшему прокси (dev-Nginx) |
| `GITHUB_CLIENT_ID`          | —                                    | Client ID GitHub App для входа через GitHub; задаётся вместе с `GITHUB_CLIENT_SECRET` или не задаётся                                                                  |
| `GITHUB_CLIENT_SECRET`      | —                                    | Client secret GitHub App; секрет, в `.env.example` не пишется                                                                                                          |
| `GITHUB_OAUTH_CALLBACK_URL` | —                                    | Callback URL для GitHub App, когда адрес не выводится из запроса; если браузерный хост из `X-Forwarded-Host`/`Host` совпадает с хостом `CORS_ORIGIN`, берётся `{CORS_ORIGIN}/api/auth/github/callback`, иначе это значение, а без него — `{protocol}://{host}/api/auth/github/callback` |
| `GITHUB_APP_ID` | — | Числовой App ID GitHub App для интеграции; нужен вместе с остальными `GITHUB_APP_*` и ключом шифрования |
| `GITHUB_APP_SLUG` | — | Slug GitHub App в URL установки `https://github.com/apps/{slug}/installations/new` |
| `GITHUB_APP_PRIVATE_KEY` | — | Приватный ключ GitHub App в base64 (PEM, одной строкой); секрет, в `.env.example` не пишется |
| `GITHUB_TOKEN_ENCRYPTION_KEY` | — | Base64 ровно 32 байт для AES-256-GCM шифрования user-токенов GitHub; секрет |
| `GITHUB_WEBHOOK_SECRET` | — | Секрет webhook GitHub App; пока обязателен для `configured: true` интеграции |
| `GITHUB_LINK_CALLBACK_URL` | — | Запасной callback URL подключения GitHub к аккаунту; если не задан, строится как `/api/auth/github/link/callback` по тому же правилу, что `GITHUB_OAUTH_CALLBACK_URL` |

Локальный Redis работает без аутентификации. Запуск сервисов, смена портов и работа с существующими данными —
в [инструкции Docker Compose](../../README.md#локальные-postgresql-и-redis).

Загрузка работает через `pnpm dev:api` и `pnpm dev`. Для `pnpm dev` задача `api#dev` в `turbo.json` разрешает
передачу `PORT`, `CORS_ORIGIN`, `POSTGRES_*`, `REDIS_*`, `SMTP_*`, `MAIL_FROM`, `RATE_LIMIT_ENABLED`, `TRUST_PROXY`
и `GITHUB_*` из терминала только в API.
При каждом перезапуске API в watch-режиме корневой `.env` читается заново. Изменение самого `.env` автоматически не
перезапускает Nest: после правки остановите dev-команду через Ctrl+C и запустите снова.

Без `.env` бэкенд тоже запустится — со значениями по умолчанию. Список переменных и проверка — в
[`src/config/env.schema.ts`](./src/config/env.schema.ts): при неверном значении бэкенд не стартует и пишет, какая
переменная не так. В коде значения берите через `ConfigService`, а не из `process.env`. Подробнее —
в [правилах бэкенда](./AGENTS.md#current-state).

Переменные файлов не используют подстановки `${...}`: хост, порт и учётные данные хранятся отдельными полями.

Эти же переменные `POSTGRES_*` читают и API, и `drizzle-kit` (см. [«База данных»](#база-данных)). Переменные `REDIS_*`
читает адаптер socket.io (`connectWebSockets()` в [`src/app.setup.ts`](./src/app.setup.ts)).

Для запуска API в контейнере используйте [Dockerfile](./Dockerfile) с контекстом из корня монорепозитория.
Сборка и конфигурация общего dev-стенда описаны в [deploy/README.md](../../deploy/README.md).

## Диагностика API

Для обычной разработки ничего включать не нужно. Чтобы посмотреть метрики локально,
можно запустить `METRICS_PORT=9091 pnpm dev:api` и открыть `http://localhost:9091/metrics`.
Порт слушает все интерфейсы без авторизации. Используйте его только в доверенной сети.

В [monitoring](./src/monitoring/) для каждого экземпляра приложения создаётся свой реестр.
HTTP middleware измеряет время до завершения ответа, включая проверки доступа.
Предупреждения, ошибки и итоговая запись HTTP содержат метод и шаблон маршрута без параметров запроса.
Интерсептор добавляет класс и метод контроллера. До выбора маршрута используется `unmatched`,
для прерванного запроса — `status_class="aborted"`. В логах отклонённого до интерсептора
запроса будут `HTTP` и `request`. Значение `X-Request-ID` берётся от прокси при включённом
`TRUST_PROXY`, поэтому прокси должен перезаписывать его. При прямом запуске оставьте `TRUST_PROXY=0`.

Новые методы контроллеров и обработчики `@SubscribeMessage` в `RealtimeGateway` учитываются автоматически.
Для каждого вызова обработчика создаётся свой `requestId`. Результат `rejected` означает отказ,
`error` — исключение или ответ с `unavailable`. Если обработчик без ACK перехватывает ошибку
и возвращает `void`, укажите результат в контексте операции, как в `typing:set`.
Обработка события измеряется с момента входа в интерсептор, без сетевой доставки.

Используйте обычный Nest `Logger` с именем класса. При запуске через `main.ts` он пишет JSON.
Для предупреждений и ошибок сохраняются только известные постоянные описания из
[ApplicationLogger](./src/monitoring/application-logger.ts). Не передавайте содержимое запроса,
секреты или исходный текст исключений даже в отладочные сообщения.

## База данных

PostgreSQL через Drizzle v1 (`1.0.0-rc.6`) и `@nestjs/drizzle`. Почему Drizzle и какие соглашения — в
[ADR-0012](../../docs/adr/0012-orm-drizzle.md). Это RC, поэтому сверяйтесь с
[документацией v1](https://orm.drizzle.team/docs/overview), а не с примерами для 0.x.

- [`src/database/`](./src/database/) — подключение (`DatabaseModule`), тип `Database`, `isUniqueViolation`, `isForeignKeyViolation`.
- `src/<домен>/<домен>.table.ts` — таблицы домена. Каждый такой файл добавьте в
  [`src/database/schema.ts`](./src/database/schema.ts), иначе `drizzle-kit` его не увидит.
- [`migrations/`](./migrations/) — миграции, по папке на каждую. Настройки `drizzle-kit` —
  [`drizzle.config.ts`](./drizzle.config.ts).

Сервис получает базу так:

```ts
import { InjectDrizzle } from '@nestjs/drizzle';
import type { Database } from '../database/database.js';

@Injectable()
export class UsersService {
  constructor(@InjectDrizzle() private readonly db: Database) {}
}
```

При старте API проверяет подключение: если база не запущена, сервер сразу останавливается с ошибкой
`Cannot connect to PostgreSQL…`. Поднимите её: `pnpm infra:up`.

**Новая таблица или изменение схемы:**

1. Опишите таблицу в `src/<домен>/<домен>.table.ts` (имена — явно, в snake_case) и добавьте файл в `schema.ts`.
2. `pnpm --filter api db:generate` — создаст папку миграции. Прочитайте `migration.sql`: этот SQL уйдёт в базу.
3. `pnpm --filter api db:migrate` — применит миграции к локальной базе.
4. Закоммитьте папку миграции целиком. Руками её не правьте, `drizzle-kit push` не используйте. Исключение —
   ручной SQL для backfill данных или триггеров, которые не генерирует `drizzle-kit`: тогда комментарий в
   миграции объясняет причину, `db:check` при этом проходит.

После `git merge origin/main` запустите `pnpm --filter api db:check` (миграции веток не конфликтуют), затем
`db:migrate`. Если `db:check` нашёл конфликт:

1. Если в миграциях вашей ветки есть ручной SQL (backfill данных или триггер), сохраните его: `db:generate` его не
   восстановит.
2. Удалите папки миграций своей ветки.
3. Пересоздайте локальную базу: `docker compose down -v`, затем `pnpm infra:up`. `-v` удаляет тома, то есть все
   локальные данные PostgreSQL **и Redis**, не только миграции.
4. `pnpm --filter api db:migrate` — применит миграции из `main`.
5. `pnpm --filter api db:generate` — заново создаст миграцию вашей ветки поверх них.
6. Перенесите сохранённый ручной SQL в новую `migration.sql` с комментарием, как в исходной миграции.
7. `pnpm --filter api db:migrate` — применит её, иначе в базе не будет изменений вашей ветки.

## Авторизация

Решение, контракт `/api/auth/*`, срок сессии и коды ошибок — [ADR-0013](../../docs/adr/0013-auth-server-session.md),
сами эндпоинты — в Swagger UI. Код — [`src/auth/`](./src/auth/) и [`src/users/`](./src/users/), остальное делает пакет
`@nestjs/authentication`. Как писать код рядом с ним (пути по умолчанию требуют сессию, `@Public()`, `@CurrentUser()`) —
[`AGENTS.md`](./AGENTS.md#authentication).

Регистрация не входит: сессия появляется только после кода из письма
([ADR-0017](../../docs/adr/0017-email-verification-code.md)). Локально письма ловит Mailpit — http://localhost:8025.

Попробовать без фронтенда (cookie сохранится в файл):

```bash
curl -H 'Content-Type: application/json' \
  -d '{"name":"Ann","email":"ann@example.com","password":"secret-123"}' localhost:3001/api/auth/register
# код — в теме письма в Mailpit
curl -c /tmp/jar -H 'Content-Type: application/json' \
  -d '{"email":"ann@example.com","password":"secret-123","code":"123456"}' localhost:3001/api/auth/verify-email
curl -b /tmp/jar localhost:3001/api/auth/me
```

При разработке cookie называется `sid`, а не `__Host-sid` — почему, см. ADR-0013. По `http://` открывайте фронтенд
только на `localhost`: с другого адреса (например, `http://192.168.1.10:3000` с телефона) браузер отбросит
`Secure`-cookie, вход ответит 200, но `/me` — 401. Для такого случая нужен HTTPS.

### Вход через GitHub (KAN-56)

Один GitHub App используется и для входа, и для будущей интеграции. Вход — OAuth2 (не OIDC):
`GET /api/auth/github?returnTo=/path` кладёт случайный `state` и проверенный `returnTo` в короткоживущую
`httpOnly`-cookie (`__Host-github_oauth_state` с `Path=/` на HTTPS-фронтенде или `github_oauth_state` с
`Path=/api/auth/github` на `http://localhost`; `SameSite=Lax`, `Secure` на HTTPS, 10 минут), сохраняет
`state` в Redis (`auth:github:oauth-state:<sha256(state)>`, TTL 10 минут) и отвечает 302 на GitHub. Если GitHub не
настроен или Redis недоступен, вход не начинается (fail-closed) — редирект на `/login?error=oauth_failed` без cookie
(с проверенным `returnTo`, если он не `/`).
`GET /api/auth/github/callback` сверяет `state` с cookie, атомарно изымает его в Redis (`consume` до разбора `error` и
`code`: повтор и отмена `access_denied` тоже расходуют `state`), меняет `code` на токены GitHub только на сервере
(запрос идёт с `scope=offline_access`; если задан `GITHUB_TOKEN_ENCRYPTION_KEY`, access и refresh-токены сохраняются
в `user_github_accounts` в зашифрованном виде, иначе вход работает без сохранения токенов; сами токены не отдаются и
не логируются), читает `/user` и `/user/emails`, берёт **подтверждённый основной** email и
через `SignInService` ставит обычную cookie сессии, после чего отвечает 302 на `{CORS_ORIGIN}{returnTo}`. Ошибки
(отказ `access_denied`, сбой GitHub, несовпадение/повтор/отсутствие `state`, недоступный Redis, нет подтверждённого
основного email или у пользователя уже привязан другой GitHub-аккаунт) — 302 на `{CORS_ORIGIN}/login?error=<код>`; если
cookie `state` совпала и проверенный `returnTo` не `/`, добавляется `&returnTo=<path>`.

Привязка в `user_github_accounts`: по `github_id`, иначе по подтверждённому основному email (существующий подтверждённый
аккаунт сохраняет имя и пароль; неподтверждённый забирается с очисткой пароля и кодов, как в ADR-0017; неподтверждённый
основной или подтверждённый дополнительный email для привязки не подходит), иначе создаётся новый пользователь с
`password_hash = NULL` и заполненным `email_verified_at`. Без `GITHUB_CLIENT_ID` и `GITHUB_CLIENT_SECRET` бэкенд
запускается, но оба маршрута отвечают редиректом на `/login?error=oauth_failed`. Поток для фронтенда — в
[`docs/auth-flows.md`](../../docs/auth-flows.md#вход-через-github).

В настройках GitHub App должны быть прописаны callback URL `https://95.182.102.76/api/auth/github/callback` (стенд),
`http://localhost:3000/api/auth/github/callback` (`pnpm dev:web` через прокси Next.js и локальный прокси на стенд) и, если
используется прямой доступ к API, `http://localhost:3001/api/auth/github/callback`; также включите пользовательское
право `Email addresses: Read-only` — без него `/user/emails` не отдаст подтверждённый email. `GITHUB_CLIENT_ID` и
`GITHUB_CLIENT_SECRET` — только в `.env` или секретах стенда, не в git. `GITHUB_OAUTH_CALLBACK_URL` задаёт запасной
callback URL, когда браузерный хост запроса не совпадает с хостом `CORS_ORIGIN`; если Next.js проксирует `/api/*` с
`localhost:3000`, запрос приходит с `X-Forwarded-Host: localhost:3000`, совпадает с `CORS_ORIGIN` и callback строится на
`CORS_ORIGIN` — так `state`-cookie остаётся на фронтенде. Для фронтенда на другом домене (например, Netlify) адрес
фронтенда должен быть в `CORS_ORIGIN`, а callback на этом домене — в GitHub App; иначе `state`-cookie не вернётся на
бэкенд.

### GitHub-интеграция (KAN-139)

Один GitHub App используется для входа и для подключения репозитория проекта ([ADR-0027](../../docs/adr/0027-github-integration.md)).
Вход через GitHub работает, когда заданы `GITHUB_CLIENT_ID` и `GITHUB_CLIENT_SECRET`; без них `/api/auth/github*`
отвечает редиректом с `error=oauth_failed`. Для работы интеграции дополнительно нужны `GITHUB_APP_ID`,
`GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_TOKEN_ENCRYPTION_KEY` и `GITHUB_WEBHOOK_SECRET`. Пока заданы
не все переменные интеграции, настройки отвечают `configured: false`, получение установок, репозиториев установки и
создание подключения — `503 github_not_configured`, а `/api/auth/github/link*` перенаправляет с
`github=oauth_failed`; изменение и удаление уже созданного подключения конфигурацию не проверяют. Приватный ключ и
ключ шифрования хранятся только в окружении/секретах, не в git и не в образе.

Настройки GitHub App (callback URL, Setup URL `/github/setup`, webhook URL, права и события), контракт маршрутов
`/api/workspaces/{id}/projects/{projectId}/github*` и `/api/auth/github/link*`, коды ошибок и правила реализации —
в [ADR-0027](../../docs/adr/0027-github-integration.md), Swagger `/api/docs` и [docs/github.md](./docs/github.md).
`DELETE /api/auth/github/link` (KAN-156) идемпотентно отвязывает личный GitHub-аккаунт текущего пользователя:
удаляет строку `user_github_accounts` с токенами, не меняет сессию и не затрагивает подключение репозитория проекта.
Конфликты при привязке возвращаются отдельными кодами в редиректе: `github=account_linked_elsewhere` (GitHub уже
привязан к другому пользователю) и `github=another_account_linked` (у пользователя уже привязан другой GitHub).
Поток для фронтенда — в [docs/auth-flows.md](../../docs/auth-flows.md#подключение-github-к-уже-вошедшему-пользователю-kan-139).


События GitHub, привязка PR и уведомления (KAN-140, [ADR-0027](../../docs/adr/0027-github-integration.md)):

- `POST /api/github/webhooks` — публичный webhook без сессии; проверяет `X-Hub-Signature-256` по сырым байтам тела
  (сырое тело до 2 МБ читается только на этом маршруте в `app.setup.ts`; остальные JSON-маршруты сохраняют
  стандартный лимит 100 КБ; на dev-стенде Nginx пропускает до 2 МБ только для этого пути), затем в одной транзакции
  записывает `X-GitHub-Delivery` и обрабатывает событие.
  Повторная доставка отвечает `200` без эффектов, ошибка откатывает и доставку, и изменения. `ping` и неизвестные
  события — `200`. Тело webhook и токены не логируются.
- События `pull_request`, `check_suite`, `status`, `repository` и `github_app_authorization` сохраняют PR и проверки,
  очищают токены при отзыве авторизации, связывают активные задачи по ключу `<project.key>-<номер>` в
  заголовке/описании PR (ручная отвязка оставляет отклонённую связь, чтобы auto-link её не вернул), применяют
  отдельные авто-переходы `opened`, `reopened`, `closed merged` и `closed` без merge к активным задачам (история с
  `author = null`, рассылка `task:updated`) и агрегируют CI по head-коммиту PR; новый коммит сбрасывает сводку.
  Метаданные и видимость репозитория авторитетно меняет только `repository`; PR и проверки могут лишь ужесточить
  публичный репозиторий до приватного. Устаревший снимок не перезаписывает поля PR и связи, но ещё не обработанный
  merge (`merge_processed_at IS NULL`) применяется один раз.
- Уведомления в выбранный канал пишутся `integration`-сообщениями без автора (`GithubNotificationsService`):
  открытие и merge PR — корневые сообщения, запрос ревью, финальный CI на коммит и итог состояния
  (`success`/`neutral`/`failure`; повторный failure после success тоже публикуется), закрытие без merge и остальные
  события PR — ответы в ветке PR. Для приватного репозитория текст содержит только безопасный факт и, если PR
  привязан, ключ задачи; для публичного — автора, название, ссылку и состояние проверок. При смене канала старые
  сообщения остаются историей, следующий ответ создаёт новую ветку.
- `GET .../tasks/{taskId}/pull-requests` отдаёт PR задачи с учётом доступа к приватному репозиторию (или
  `access: github_not_linked` / `repository_access_denied` с пустым списком); `POST .../pull-requests` ручной привязке
  по URL PR подключённого репозитория (installation token ограничен этим репозиторием, а ответ GitHub должен
  относиться к его `repository_id`); `DELETE .../pull-requests/{pullRequestId}` отвязывает и помечает отклонение.
  После изменений связей/данных PR и отключения репозитория в `project:<projectId>` уходит
  `github:pull_requests_updated { taskIds }` без деталей PR — клиент перезапрашивает HTTP.

## Ограничение частоты запросов

Публичные маршруты авторизации и регистрации по ссылке приглашения ограничены ([`src/rate-limit/`](./src/rate-limit/),
KAN-124) на `@nestjs/throttler` с собственным Redis-хранилищем. Окно фиксированное: оно начинается с первого запроса
в окне и не продлевается следующими; счётчики общие для всех экземпляров API (Redis). Ключ —
`ratelimit:<namespace>:<policy>:<ip|email>:<sha256>`: трекер (нормализованный IP или пара «нормализованный IP +
email») хранится только как SHA-256, сами IP и email в Redis не попадают.

| Маршрут                                           | Лимит по IP  | Лимит по IP + email |
| ------------------------------------------------- | ------------ | ------------------- |
| `POST /api/auth/login`                            | 30 за 15 мин | 10 за 15 мин        |
| `POST /api/auth/register`                         | 20 за 1 ч    | 3 за 1 ч            |
| `POST /api/auth/verify-email`                     | 20 за 10 мин | 10 за 10 мин        |
| `POST /api/auth/verify-email/resend`              | 10 за 1 ч    | 3 за 1 ч            |
| `POST /api/auth/forgot-password`                  | 10 за 1 ч    | 3 за 1 ч            |
| `POST /api/auth/reset-password`                   | 10 за 15 мин | —                   |
| `POST /api/invitations/by-token/{token}/register` | 10 за 1 ч    | —                   |
| `GET /api/auth/github`                            | 20 за 15 мин | —                   |
| `GET /api/auth/github/callback`                   | 30 за 15 мин | —                   |
| `GET /api/auth/github/link`                       | 20 за 15 мин | —                   |
| `GET /api/auth/github/link/callback`              | 30 за 15 мин | —                   |

Каждый запрос увеличивает счётчик IP и, если у политики есть лимит по email и в теле есть корректный email (после
trim, NFC и нижнего регистра), счётчик пары IP + email. Один и тот же email с другого IP имеет отдельный счётчик
пары; IPv6-адреса нормализуются по подсети `/64`, поэтому разные адреса из одной подсети `/64` делят общий счётчик
пары (IPv4-mapped IPv6 приводится к IPv4). Email в теле невалидный или отсутствует — считается только IP.
Превышение любого счётчика даёт
`429` с телом `ErrorResponse` и `errorCode: rate_limited`: `Retry-After` (целые секунды, не меньше 1) и заголовки
`X-RateLimit-Limit`, `X-RateLimit-Remaining` (0), `X-RateLimit-Reset` описывают счётчик, который исчерпан (при обоих
исчерпанных — максимальное ожидание). Ответ 429 приходит до валидации тела, обработчика, отправки писем и хеширования
пароля и не ставит cookie; успешные ответы защищённых маршрутов несут заголовки ближайшего к лимиту счётчика.
Браузер видит эти заголовки благодаря `exposedHeaders` в CORS. Существующие 60-секундные паузы остаются в
сервисах: `verify-email/resend` и `forgot-password` в течение 60 с после письма отвечают `204` и не отправляют
новое письмо (бизнес-`429` эти маршруты не возвращают); повторная отправка приглашения
(`POST /api/workspaces/{id}/invitations/{invitationId}/resend`, вне лимитов KAN-124) по-прежнему отвечает
бизнес-`429` без `errorCode`.

Если Redis недоступен, отвечает по таймауту или хотя бы один счётчик запроса завершился ошибкой, лимит не блокирует
запрос (fail-open, без заголовков); в лог пишется не больше одного предупреждения в минуту и только имя ошибки — без
ключей, IP и email. Клиент Redis создаётся лениво при первом запросе к защищённому маршруту; зависшие или упавшие
клиенты принудительно закрываются через `destroy()`, а при остановке приложения `close()` ждёт ограниченное время и
затем тоже вызывает `destroy()`. Выключить
ограничение полностью — `RATE_LIMIT_ENABLED=false` (Redis не вызывается, заголовков нет). `TRUST_PROXY` передаётся
в Express `trust proxy`: `0` (по умолчанию) игнорирует `X-Forwarded-For` и считает адрес сокета, `1` доверяет
ближайшему прокси (dev-стенд за Nginx, `deploy/dev/compose.yml`). Ставить больше прокси, чем их реально перед API,
нельзя — иначе клиент подделает IP и обойдёт лимит.

## Команды

Все команды — **из корня репозитория**:

| Команда                         | Что делает                                              |
| ------------------------------- | ------------------------------------------------------- |
| `pnpm dev:api`                  | Dev-сервер с перезапуском на :3001                      |
| `pnpm --filter api lint`        | oxlint                                                  |
| `pnpm --filter api test`        | Unit-тесты (Vitest, `src/**/*.spec.ts`)                 |
| `pnpm --filter api test:e2e`    | e2e-тесты (`test/`), нужны PostgreSQL и миграции        |
| `pnpm --filter api test:cov`    | Покрытие тестами                                        |
| `pnpm --filter api build`       | Сборка в `dist/` (заодно проверка типов)                |
| `pnpm --filter api format`      | Prettier                                                |
| `pnpm --filter api openapi`     | Записать схему API в `openapi.json` без запуска сервера |
| `pnpm --filter api db:generate` | Создать миграцию по изменениям в таблицах               |
| `pnpm --filter api db:migrate`  | Применить миграции к базе из `POSTGRES_*`               |
| `pnpm --filter api db:check`    | Проверить миграции на конфликты (после merge main)      |

Перед PR: `pnpm --filter api lint && pnpm --filter api test && pnpm --filter api build`.

Изменили эндпоинт или его схему — запустите `pnpm --filter api openapi && pnpm --filter web generate-api` и
закоммитьте [`openapi.json`](./openapi.json) вместе с клиентом Orval (`apps/web/src/shared/api/generated/`): ревьюер
видит изменение контракта в diff, а CI падает, если файлы не пересозданы.

## Если вы впервые с NestJS

- Документация: https://docs.nestjs.com. Для агентов есть индекс `https://docs.nestjs.com/llms.txt` — по markdown-странице
  на главу; агенту удобно давать ссылку на конкретную главу.
- Основные понятия по порядку: [модули](https://docs.nestjs.com/modules), [контроллеры](https://docs.nestjs.com/controllers),
  [провайдеры и DI](https://docs.nestjs.com/providers), [пайпы и валидация](https://docs.nestjs.com/pipes),
  [гарды](https://docs.nestjs.com/guards), [тестирование](https://docs.nestjs.com/fundamentals/testing).
- Проект на ESM: относительные импорты пишутся с `.js` (`./app.service.js`), а моки в тестах — `vi.fn()`, не `jest.fn()`.
