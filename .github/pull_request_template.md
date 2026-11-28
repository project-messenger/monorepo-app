<!--
Заголовок PR = будущий коммит в main (squash): `<тип>: <KAN-N> <описание на английском>`.
Правила — docs/workflow.md. Агент: заполни все разделы, удали этот комментарий.
-->

## Задача

[KAN-](https://project-group-11.atlassian.net/browse/KAN-)

## Что изменилось

<!-- Цель и результат. Затронуто несколько частей монорепы — по каждой: web / api / shared / docs. -->

## Проверка

<!-- Какие команды запущены и с каким результатом. Что НЕ проверено. Шаги ручной проверки, если нужны. -->

- [ ] Проверки затронутых пакетов зелёные (`pnpm --filter web verify` / `pnpm --filter api test` / `pnpm typecheck && pnpm build`)
- [ ] Новая логика покрыта тестами
- [ ] Изменён контракт (эндпоинты API, события WebSocket в `packages/shared`) — обновлены обе стороны, указано, совместимо ли назад, отмечен фронтендер
- [ ] Новые зависимости объяснены, `pnpm-lock.yaml` закоммичен
- [ ] Документация обновлена; принятое решение — ADR в этом PR, если нужно
- [ ] Изменился UI — приложен скриншот



<!--
PR title becomes the squash commit message in main.
Format: `<type>: <Jira-issue-key> <imperative description in English>`.
Follow docs/workflow.md. Complete all sections and remove this comment before submitting.
-->

## Task

[Jira issue key](https://project-group-11.atlassian.net/browse/KAN-N)

## Changes

<!-- Describe the purpose and outcome of the change. If multiple parts of the monorepo are affected, list changes for each (web / api / shared / docs). -->

## Verification

<!-- List the checks performed and their results. Also list checks that were not performed and explain why. Include manual testing steps and any additional actions required (dependency updates, environment variables, migrations). -->

- [ ] The working branch is based on the latest `main`. The PR covers one Jira issue, and the branch name and PR title follow the required formats.
- [ ] All required local checks passed: `pnpm typecheck`, `pnpm lint`, `pnpm build`, and checks for affected packages (`pnpm --filter web verify`, `pnpm --filter api test`).
- [ ] New logic is covered by tests.
- [ ] If the API contract or WebSocket events in `packages/shared` changed, both sides are updated, backward compatibility is stated, and the frontend developer using the contract is mentioned.
- [ ] If a new UI component was added, a Storybook story was created.
- [ ] If the UI appearance changed, a screenshot is attached.
- [ ] Any new dependencies are justified, and `pnpm-lock.yaml` is updated.
- [ ] No secrets or `.env` files containing confidential data are included in commits.
- [ ] Project documentation is updated where necessary.
- [ ] If an architectural decision was made, the corresponding ADR is added to [`docs/adr/`](../docs/adr/README.md) in the same PR and mentioned in its description.
