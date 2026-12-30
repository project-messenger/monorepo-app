# Фронтенд (`apps/web`)

Веб-клиент командного мессенджера: чаты, канбан-задачи, интеграция с GitHub, ИИ-ассистент.
Next.js 16 (App Router) + TypeScript, архитектура — Feature-Sliced Design.

Это часть монорепы. Общие команды, порты и бэкенд — в [корневом README](../../README.md).

## Быстрый старт

Все команды — **из корня репозитория**, не из `apps/web`.

```bash
pnpm install                                   # зависимости всей монорепы + git-хук husky
cp apps/web/.env.example apps/web/.env.local   # переменные фронтенда (см. ниже)
pnpm dev:web                                   # фронтенд на http://localhost:3000
```

`pnpm dev` поднимает фронтенд и бэкенд вместе.

> Ставить пакеты нужно только через pnpm и только из корня:
> `pnpm --filter web add <пакет>` (или `add -D` для dev-зависимостей).
> `npm install` в `apps/web` сломает монорепу: вместо ссылок на общее хранилище pnpm (`node_modules/.pnpm` в корне)
> в `apps/web/node_modules` появятся реальные копии пакетов и файл `package-lock.json`.
> Папки `node_modules` в `apps/*` и `packages/*` со ссылками на корневое хранилище — это норма, их создаёт `pnpm install`.

## Команды

Запуск из корня: `pnpm --filter web <команда>`.

| Команда                   | Что делает                                                          |
| ------------------------- | ------------------------------------------------------------------- |
| `verify`                  | Всё разом: typecheck + lint + Prettier + тесты. Запускайте перед PR |
| `dev`                     | Dev-сервер Next на :3000                                            |
| `build` / `start`         | Production-сборка и её запуск                                       |
| `lint`                    | ESLint + проверка архитектуры FSD (steiger)                         |
| `typecheck`               | Генерирует типы роутов Next и проверяет TypeScript                  |
| `format` / `format:check` | Prettier: отформатировать / только проверить                        |
| `test` / `test:watch`     | Unit- и компонентные тесты (Vitest + RTL)                           |
| `test:e2e`                | E2E-тесты в браузере (Playwright). Первый раз: `test:e2e:install`   |
| `storybook`               | Каталог UI-компонентов на :6006                                     |
| `generate-api`            | Сгенерировать клиент API из `apps/api/openapi.json` (Orval)         |

Перед PR: `pnpm --filter web verify && pnpm --filter web build`.

## Переменные окружения

Next читает `.env*` **из `apps/web`**, а не из корня монорепы. Шаблон — [`.env.example`](./.env.example).

| Переменная               | Зачем                                                                 | По умолчанию            |
| ------------------------ | --------------------------------------------------------------------- | ----------------------- |
| `NEXT_PUBLIC_API_URL`    | Адрес API для браузера; по умолчанию локальный Next.js                | `http://localhost:3000` |
| `API_PROXY_TARGET`       | Куда Next.js пересылает `/api/*` и `/socket.io/*`                     | `https://95.182.102.76` |
| `NEXT_PUBLIC_SENTRY_DSN` | Куда слать ошибки (Sentry или GlitchTip). Пусто — мониторинг выключен | пусто                   |

`NEXT_PUBLIC_*` попадают в браузер и подставляются **при сборке**: секреты сюда класть нельзя.

По умолчанию `pnpm dev:web` подключает фронтенд к общему dev-стенду. Открывайте
`http://localhost:3000`: браузер отправляет запросы и cookie локальному Next.js,
а тот проксирует HTTP и WebSocket по HTTPS на VDS. Запускать локальные API, PostgreSQL и Redis не требуется.

Для полностью локального режима задайте в `apps/web/.env.local`:

```dotenv
NEXT_PUBLIC_API_URL=http://localhost:3000
API_PROXY_TARGET=http://localhost:3001
```

Затем из корня: `pnpm infra:up`, `pnpm --filter api db:migrate`, `pnpm dev`.
Локальные Docker, данные и команды сохранены. Для возврата к стенду удалите `API_PROXY_TARGET`
или задайте `https://95.182.102.76`, затем перезапустите Next.js. Явно заданный
`NEXT_PUBLIC_API_URL=http://localhost:3001` по-прежнему включает прямой доступ к локальному API.
Если `.env.local` остался от старой настройки, приведите `NEXT_PUBLIC_API_URL` к `http://localhost:3000`
для работы через прокси.

Почта стенда — общий [Mailpit](https://95.182.102.76/mail/) с отдельной авторизацией;
коды и ссылки остаются в тестовом ящике. Подключение и ручная проверка — [deploy/README.md](../../deploy/README.md).
Формы `/login` и `/register` пока содержат TODO подключения API; инфраструктурная проверка
выполняет реальные запросы из браузера и не означает готовность этих форм.

## Документация

Читать по порядку, если вы новичок в проекте:

1. [Архитектура и структура папок](./docs/architecture.md) — FSD, слои, куда класть код, как связаны части приложения.
2. [Стек: какая библиотека для чего](./docs/stack.md) — каждая зависимость: зачем она нам, где лежит, когда использовать.
3. [Состояние и данные](./docs/state-and-data.md) — где хранить данные: TanStack Query, Zustand, URL, формы, WebSocket.
4. [Тестирование](./docs/testing.md) — Vitest, RTL, MSW, Playwright, Storybook: что и чем тестировать.
5. [Инструменты качества и CI](./docs/tooling.md) — линтеры, форматирование, git-хуки, CI, Sentry, Orval.
6. [Архитектура переписок и веток обсуждения](./docs/messaging.md) — история сообщений, ветки, отправка, синхронизация и права доступа.

Общая для всей монорепы документация — в [`docs/` в корне](../../docs/README.md): процесс работы (ветки, коммиты, PR),
архитектура монорепы и контракт с бэкендом, ADR, настройка ИИ-агентов.

Правила для ИИ-агентов: общие — в [корневом AGENTS.md](../../AGENTS.md), фронтенд и дизайн-система (shadcn ↔ Figma) — в
[AGENTS.md](./AGENTS.md).
