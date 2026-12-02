# Docker для локальной разработки

[← к бэклогу](./README.md) · Jira: [KAN-34](https://project-group-11.atlassian.net/browse/KAN-34)

## Зачем

ТЗ: «Docker — обязательно для локальной разработки и продакшна», «при деплое — обязательная контейнеризация». В стеке
бэкенда PostgreSQL и Redis — без Docker каждому пришлось бы ставить их локально.

## Что сделать

- [ ] KAN-37: проверить и дополнить инструкцию первого запуска вместе с другим участником команды.
- [ ] Позже: Dockerfile для `web` и `api` — вместе с задачей [Процесс релиза](./release.md). Образ `api` копирует
      workspace целиком, а не `pnpm deploy`: бэкенд загружает исходники `@app/shared` через type stripping, а Node.js не
      делает этого внутри `node_modules` ([architecture.md](../architecture.md)).
