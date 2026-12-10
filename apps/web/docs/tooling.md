# Инструменты качества и CI

[← к README](../README.md)

## Что происходит с вашим кодом

```mermaid
flowchart LR
    Edit["Пишете код"] --> Commit["git commit"]
    Commit --> Hook["husky → lint-staged:<br/>ESLint --fix + Prettier<br/>по изменённым файлам"]
    Hook --> Push["git push → PR"]
    Push --> CI["GitHub Actions:<br/>install → typecheck → lint → build → Orval<br/>(Orval: зелёный не гарантирует актуальность)"]
    CI --> Review["Ревью + approve"]
    Review --> Merge["Squash merge в main"]
```

## Линтеры и форматирование

| Инструмент     | Что проверяет                                                                         | Конфиг               | Запуск                        |
| -------------- | ------------------------------------------------------------------------------------- | -------------------- | ----------------------------- |
| **ESLint**     | Ошибки в коде, правила React и Next (хуки, `next/image`, доступность)                 | `eslint.config.mjs`  | `pnpm --filter web lint`      |
| **steiger**    | Архитектуру FSD: импорт только вниз, публичный API слайсов, лишние слайсы             | `steiger.config.mjs` | входит в `lint`               |
| **Prettier**   | Форматирование. Плагин Tailwind сортирует классы, в том числе внутри `cn()` и `cva()` | `.prettierrc.json`   | `pnpm --filter web format`    |
| **TypeScript** | Типы                                                                                  | `tsconfig.json`      | `pnpm --filter web typecheck` |

Настройте редактор: форматирование Prettier при сохранении и подсветка ESLint. Для VS Code — расширения
_Prettier_, _ESLint_ и _Steiger_ (FSD).

Что делать, если ругается steiger:

- `forbidden-imports` — импорт из слоя выше или из соседнего слайса. Поднимите код ниже или объедините
  слайсы на слое выше.
- `no-public-api-sidestep` — импорт в обход `index.ts`. Экспортируйте нужное из `index.ts` слайса.
- `insignificant-slice` — слайс используется только в одном месте. Возможно, его стоит слить с потребителем.

## Git-хук перед коммитом

`husky` (в корне монорепы) запускает `lint-staged`, тот для изменённых файлов `apps/web` выполняет
`eslint --fix` и `prettier --write` (конфиг — `apps/web/.lintstagedrc.mjs`). Если ESLint нашёл то, что не
исправить автоматически, коммит не создастся — исправьте ошибку и закоммитьте снова.

Хук ставится сам при `pnpm install`. Обходить его (`--no-verify`) не нужно: CI всё равно не пропустит.

## CI

`.github/workflows/ci.yml` запускается на каждый PR в `main`:

1. `pnpm install --frozen-lockfile` — падает, если `pnpm-lock.yaml` не соответствует `package.json`.
   Поставили пакет — закоммитьте и lockfile.
2. `pnpm typecheck`, `pnpm lint`, `pnpm build` — по всей монорепе.
3. Проверка контракта API: CI пересоздаёт `apps/api/openapi.json` и клиент Orval и падает, если они отличаются от закоммиченных.
4. `pnpm test` — unit- и компонентные тесты (Vitest) фронтенда и бэкенда.
5. e2e-тесты бэкенда с PostgreSQL в service container.

Правила команды ([Процесс работы](../../../docs/workflow.md#проверки-на-pr)) требуют, чтобы на каждом PR проходили линтинг, проверка FSD, тесты, проверка типов и сборка. **Проверки Prettier и e2e (Playwright) в CI пока нет** ([бэклог](../../../docs/backlog/ci-checks.md)). Поэтому запускайте `pnpm --filter web verify` локально: он включает Prettier.

Формат сообщений коммитов и имён веток (ключ задачи Jira, типы коммитов) тоже нигде не проверяется автоматически — он описан в [Процессе работы](../../../docs/workflow.md#сообщения-коммитов).

## Orval — клиент API из Swagger

Бэкенд описывает эндпоинты через Swagger и записывает схему в файл `apps/api/openapi.json`; Orval читает этот файл и
генерирует zod-схемы моделей, типы и хуки TanStack Query в `src/shared/api/generated`. Запускать бэкенд не нужно.

```bash
pnpm --filter api openapi          # если менялся бэкенд: обновить openapi.json
pnpm --filter web generate-api
```

- Сгенерированный код **не правим руками** — перезапишется. Он исключён из ESLint и Prettier.
- Модели — zod-схемы: `generated/model/*.zod.ts` вместо интерфейсов `*.ts`. Из ограничений OpenAPI (`minLength`,
  `maxLength`, `pattern`) Orval выводит константы — `registerRequestNameMin`, `registerRequestEmailMax` и т.п. — и
  сам объект схемы. Тип модели прежний (`export type RegisterRequest = zod.input<...>`), поэтому `import type` из
  `@/shared/api` не меняется. Константы и схемы — значения, а barrel отдаёт модели только как типы
  (`export type *`), поэтому их берут из `@/shared/api/generated/model`.
- Все сгенерированные запросы идут через мутатор `apiFetch` (`src/shared/api/http.ts`, подключён в `override.mutator`): он добавляет `API_URL` и cookie сессии, бросает `ApiError` на не-2xx и возвращает само тело ответа (`override.fetch.includeHttpResponseReturnType: false`). Как пользоваться хуками — [Состояние и данные](./state-and-data.md#запросы-к-бэкенду-хуки-orval).
- После изменения эндпоинтов перегенерируйте и закоммитьте `openapi.json` и клиент — иначе CI упадёт.

## Sentry / GlitchTip

Ошибки из браузера и с сервера Next уходят в Sentry (или совместимый GlitchTip), если задан `NEXT_PUBLIC_SENTRY_DSN`.
Локально переменную можно не задавать — SDK тогда выключен.

## Если что-то сломалось после установки пакетов

Симптомы: в `pnpm dev` ошибки вида `Could not find the module "…/next/dist/…" in the React Client Manifest`,
`Could not validate that a segment in your UI has instant navigation … Dropped segment`, хотя код не менялся.

Причина: pnpm создаёт отдельную копию пакета для каждого набора его peer-зависимостей. Поставили пакет, который
Next.js объявляет необязательной зависимостью (например, `@playwright/test`), — появилась новая копия Next, а кэш
Turbopack в `apps/web/.next` всё ещё ссылается на старую. Лечится чистой переустановкой (остановите `pnpm dev`):

```bash
rm -rf apps/web/.next node_modules apps/*/node_modules packages/*/node_modules
pnpm install
```

Lockfile при этом не меняется — ставятся те же версии.

## Переносы строк

У файлов фронтенда — LF (`apps/web/.gitattributes`). Если в Windows включён `core.autocrlf`, git всё равно
сохранит LF, и Prettier не будет ругаться на каждый файл.
