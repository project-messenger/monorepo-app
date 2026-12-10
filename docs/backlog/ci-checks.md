# Проверка форматирования в CI и pre-commit для остальных файлов

[← к бэклогу](./README.md) · Jira: —

## Зачем

ТЗ: «на каждый пул реквест прогоняем линтеры, тесты, билд проекта, typecheck через ts». Тесты (unit и e2e бэкенда)
и pre-commit для `apps/api` уже подключены (KAN-65). Осталось форматирование: Prettier в CI не проверяется, а
pre-commit не трогает часть файлов.

## Как устроено сейчас

CI вызывает задачи Turborepo из корня (`pnpm test` → `turbo run test`), а Turborepo запускает одноимённый скрипт в
каждом пакете, где он есть. Поэтому заглушки не нужны: добавили пакету скрипт — CI его подхватил.

lint-staged для каждого файла берёт ближайший конфиг `.lintstagedrc.mjs`. Конфиги есть у `apps/web` и `apps/api`;
файлы `packages/shared`, `docs/` и корня не попадают ни под один.

## Что сделать

- [ ] Почистить markdown в `main`, который не проходит `prettier --check` (например, корневой `README.md`).
- [ ] `apps/api`: скрипт `format:check` (сейчас есть только `format`).
- [ ] `turbo.json` и корневой `package.json`: задача и скрипт `format:check`; шаг `pnpm format:check` в
      `.github/workflows/ci.yml`.
- [ ] `packages/shared`: решить, чем проверять (сейчас только `typecheck`, нет ни линтера, ни Prettier-конфига) и
      нужен ли ему lint-staged.
- [ ] Markdown вне `apps/web` (`docs/`, корень, `apps/api`): решить, форматировать ли его в pre-commit.
- [ ] e2e фронтенда (Playwright) — отдельным шагом, когда появятся реальные сценарии.
- [ ] Обновить `README.md` и `docs/workflow.md`, если меняется список обязательных проверок.

Имя job `Build, Lint & Verify Contract Safety` не менять: оно указано как обязательная проверка в ruleset `main`. Если
переименовать — сначала поправить ruleset, иначе merge заблокируется.
