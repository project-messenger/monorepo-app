# Docker для локальной разработки

[← к бэклогу](./README.md) · Jira: [KAN-34](https://project-group-11.atlassian.net/browse/KAN-34)

## Зачем

ТЗ: «Docker — обязательно для локальной разработки и продакшна», «при деплое — обязательная контейнеризация». В стеке
бэкенда PostgreSQL и Redis — без Docker каждому пришлось бы ставить их локально.

## Что сделать

- [ ] KAN-37: проверить и дополнить инструкцию первого запуска вместе с другим участником команды.
- [ ] Dockerfile для `web` — вместе с задачей [Процесс релиза](./release.md).
- Dockerfile API и конфигурация общего dev-стенда подготовлены в KAN-47 — [инструкция](../../deploy/README.md).
  В образе API `@app/shared` собирается в JavaScript перед `pnpm deploy`: Node.js не отбрасывает типы
  внутри `node_modules` ([architecture.md](../architecture.md)).
