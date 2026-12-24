# Общий dev-стенд

Общий API для разработки и проверки приложения командой. На сервере (VDS) работают API, PostgreSQL, Redis,
тестовая почта Mailpit и сбор логов Grafana/Loki/Alloy. Вход — через Nginx по HTTPS.
Стенд работает и автоматически обновляется из проверенного `main` — см. [текущий статус](#текущий-статус).

| Что нужно | Где открыть |
| --- | --- |
| Локальный фронтенд | `http://localhost:3000` |
| Swagger через локальный прокси | `http://localhost:3000/api/docs` |
| Общая тестовая почта | [Mailpit](https://95.182.102.76/mail/) — общий логин и пароль выдаёт владелец стенда |
| Логи сервисов | [Grafana](https://95.182.102.76/grafana/) — учётную запись выдаёт администратор |
| Проверка API, PostgreSQL и Redis | [`/api/ready`](https://95.182.102.76/api/ready) |

<a id="подключение-команды-и-ручная-приёмка-kan-48"></a>

## Подключение команды

После клонирования репозитория выполните из его корня:

```sh
pnpm install
pnpm dev:web
```

Откройте **`http://localhost:3000`**. Локальные API и Docker для этого режима не нужны:
Next.js пересылает HTTP и WebSocket на `https://95.182.102.76`.

Если сохранился старый `apps/web/.env.local`, задайте:

```dotenv
NEXT_PUBLIC_API_URL=http://localhost:3000
API_PROXY_TARGET=https://95.182.102.76
```

Перезапустите Next.js. Cookie остаётся на localhost; прямой адрес VDS в `NEXT_PUBLIC_API_URL`
для браузерной сессии не подходит. Другой порт или `127.0.0.1` вместо `localhost` меняет origin.

Для входа через GitHub в этом режиме в GitHub App должен быть зарегистрирован callback URL
`http://localhost:3000/api/auth/github/callback` (его подставляет API по `X-Forwarded-Host` прокси Next.js, если
хост совпадает с `CORS_ORIGIN` стенда — `http://localhost:3000`). На стенде в `/etc/messenger-dev/api.env` должны
быть заданы `GITHUB_CLIENT_ID` и `GITHUB_CLIENT_SECRET`, а для GitHub-интеграции — остальные секреты и настройки
GitHub App из [OPERATIONS.md](./OPERATIONS.md#файлы-и-доступ).

Письма наружу не отправляются: коды регистрации и ссылки ищите в общем Mailpit.
При открытии Mailpit браузер запросит общий логин и пароль. Сохраните их в менеджере паролей;
в `.env.local` этот доступ добавлять не нужно.
Участники с доступом видят весь ящик — используйте тестовые аккаунты.
Формы входа и регистрации пока не подключены к API; ручную проверку можно выполнить через Swagger.

## Полностью локальная разработка

Для изменений API своей ветки используйте локальный стек. Подготовьте
[корневой `.env`](../README.md#настройка-окружения-env), а в `apps/web/.env.local` задайте:

```dotenv
NEXT_PUBLIC_API_URL=http://localhost:3000
API_PROXY_TARGET=http://localhost:3001
```

```sh
pnpm infra:up
pnpm --filter api db:migrate
pnpm dev
```

PostgreSQL, Redis и Mailpit работают в локальном Docker; API и фронтенд — на компьютере.
Локальная почта: `http://localhost:8025`. Данные с VDS не копируются и не синхронизируются.
`pnpm infra:down` сохраняет локальные данные. Запуск локального API сам по себе не переключает на него фронтенд.

Для входа через GitHub локально в корневом `.env` задайте `GITHUB_CLIENT_ID` и `GITHUB_CLIENT_SECRET`; callback
URL для этого режима тоже `http://localhost:3000/api/auth/github/callback` (фронтенд проксирует `/api` через
Next.js). Если фронтенд ходит на локальный API напрямую (`NEXT_PUBLIC_API_URL=http://localhost:3001`), нужен ещё
`http://localhost:3001/api/auth/github/callback` в GitHub App. Оба адреса и право `Email addresses: Read-only`
проверьте в настройках GitHub App.

## Проверка связок фронтенда и API

Мини-чек-лист перед ручной проверкой входа через GitHub и запросов с cookie:

| Связка | Где открыт фронтенд | Куда идут `/api/*` | Что проверить |
| --- | --- | --- | --- |
| `pnpm dev:web` → dev-стенд | `http://localhost:3000` | прокси Next.js на `https://95.182.102.76` | `GET http://localhost:3000/api/auth/github` уходит на GitHub с `redirect_uri=http://localhost:3000/api/auth/github/callback` и ставит `github_oauth_state` на `localhost`; на стенде в `api.env` есть `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET`, его `CORS_ORIGIN` — `http://localhost:3000`; callback из GitHub возвращается на `localhost:3000` и проксируется на стенд |
| локальный API + локальный фронтенд | `http://localhost:3000` | прокси Next.js на `http://localhost:3001` | заданы `GITHUB_*` в корневом `.env`, подняты `pnpm infra:up` и миграции; в GitHub App есть `http://localhost:3000/api/auth/github/callback`; после callback cookie сессии остаётся на `localhost`, `GET http://localhost:3000/api/auth/me` — 200 |
| прямой доступ к локальному API | `http://localhost:3000` | браузер ходит на `http://localhost:3001` (`NEXT_PUBLIC_API_URL`) | в GitHub App есть `http://localhost:3001/api/auth/github/callback`; `CORS_ORIGIN=http://localhost:3000`; после входа успешный callback и 200 от `/api/auth/me` на API |
| Netlify (production и deploy preview) | `https://syncapp11.netlify.app` / `https://deploy-preview-74--syncapp11.netlify.app` | зависит от `NEXT_PUBLIC_API_URL` сборки Netlify | конфигурация Netlify в этом репозитории не хранится: проверьте в панели Netlify, куда идут `/api/*`; если через прокси на том же домене — домен фронтенда должен быть в `CORS_ORIGIN` API, а `{домен}/api/auth/github/callback` — в GitHub App; для preview-домена нужен свой callback или API на своём домене; после смены настроек пересоберите/перезапустите фронтенд и проверьте `Set-Cookie` и `/api/auth/me` |

Браузер разделяет cookie по домену и пути, но не по порту: локальные режимы (`localhost:3000` и `localhost:3001`) используют
одно имя `github_oauth_state` и общий путь, поэтому параллельные попытки входа в двух режимах перезапишут `state` друг
друга. Проверяйте вход по одному режиму за раз; при ошибке `oauth_failed` начните вход заново.

## Работа с БД и изменениями API

- Схему БД и миграции разрабатываем локально и коммитим вместе с кодом — [инструкция API](../apps/api/README.md#база-данных).
- Общий стенд использует свою БД; её порты наружу не открыты, фронтендеру не нужны её пароли.
- Изменения своей ветки появятся на VDS после доставки соответствующего коммита.
  Туда автоматически попадает проверенный `main`, миграции выполняются перед обновлением API.

<a id="логи-и-внешний-мониторинг-kan-50"></a>

## Логи и мониторинг

В Grafana откройте **Explore → Loki**, выберите время сбоя и сервис:

```logql
{environment="dev", service="api"} |~ "(?i)error|exception|failed"
```

Для запросов через прокси используйте `service="nginx"`; другие имена совпадают с сервисами Compose.
`/api/ready` возвращает 503 при отказе PostgreSQL/Redis; `/api/health` проверяет только HTTP-процесс.

Срок хранения логов на VDS настроен на семь дней. При полном отключении сервера они недоступны до восстановления;
внешнюю доступность и email-уведомления обеспечивает Grafana Cloud.
Диагностика, настройки уведомлений и управление доступом — в [руководстве администратора](./OPERATIONS.md).

<a id="автоматический-деплой-kan-49"></a>

## Обновление стенда

**Успешный CI main → приватный образ в GitHub Container Registry (GHCR) → VDS**.
Образ, конфигурация и миграции берутся из одного коммита. Старый запуск не возвращает старую версию.
Каждые 15 минут [таймер systemd на VDS](./OPERATIONS.md#резервная-сверка-на-vds) сверяет версию
и восстанавливает доставку опубликованного образа после сбоя SSH.
Обновление может ненадолго прерывать API. Откат выполняет администратор, без автоматического отката схемы БД.

Первичная установка, секреты, включение доставки, диагностика, откат и локальные проверки —
[OPERATIONS.md](./OPERATIONS.md). Обоснование решений — ADR
[0021](../docs/adr/0021-shared-dev-access-and-mail.md),
[0022](../docs/adr/0022-shared-dev-deployment.md),
[0023](../docs/adr/0023-shared-dev-monitoring.md),
[0024](../docs/adr/0024-shared-dev-environment.md).

<a id="статус-приёмки-kan-46-на-11-декабря-2026-года"></a>

## Текущий статус

24 декабря 2026 года [Actions доставил `9e16f3d`](https://github.com/project-messenger/monorepo-app/actions/runs/51550869069).
После контрольного отката на `1899d08` и снятия паузы таймер самостоятельно вернул `9e16f3d`.
Проверены совпадение образа API, готовность `/api/ready`, пропуск актуальной здоровой версии
(`UNCHANGED_SHA`) и штатный пропуск при занятой блокировке (код 75).

На **12 декабря 2026 года** на VDS автоматически доставлен `43a44a2` после
[успешного CI main](https://github.com/project-messenger/monorepo-app/actions/runs/48960227742).
Доверенная команда сверена с проверенным кодом, проверка деплоя использует `/api/ready`, пауза снята.
Исправления ревью, включая маскирование токенов в Nginx-логах, доставлены вместе с конфигурацией стенда.
Принятие ADR не завершает эксплуатационную приёмку KAN-46/49/50.

Проверено на VDS:

- [Actions → приватный GHCR → VDS](https://github.com/project-messenger/monorepo-app/actions/runs/48962750467):
  совпадение SHA, digest и работающего API, готовность восьми сервисов, новые таблицы миграций и внешний HTTPS `/api/ready`.
- Контролируемый отказ финальной deploy-проверки после обновления API и возврат ручного `a70c8d0`
  по комплекту `/var/lib/messenger-dev/manual-recovery`. Старый API работает с новыми миграциями;
  прежние данные PostgreSQL и Mailpit сохранены. Это комплект возврата приложения, не резервная копия БД.
- [Повтор старого CI `7d5061b`](https://github.com/project-messenger/monorepo-app/actions/runs/48954738862)
  вызвал [сверку актуального `43a44a2`](https://github.com/project-messenger/monorepo-app/actions/runs/48963921929):
  `UNCHANGED_SHA`, без повторных миграций и reload Nginx.
- [Восстановление остановленного Alloy](https://github.com/project-messenger/monorepo-app/actions/runs/48964308466)
  через Actions на том же SHA, без нового коммита; API оставался доступен.
- CI записал кеш слоёв BuildKit, а публикация API прочитала его с результатами `CACHED` —
  [исправление и настройка кеша](https://github.com/project-messenger/monorepo-app/pull/60).

Протоколы приёмки — `/home/admin/kan49-acceptance/`, контрольные отпечатки данных — в закрытом
`/var/lib/messenger-dev/acceptance-43a44a2384c428dc5c058660ceeefb93935a8379/`.
Обновление времени активности сессии проверено отдельно от сохранности остальных полей.

Осталось проверить:

- При появлении второй успешной автоматической версии — административный `rollback SHA` между
  двумя сохранёнными версиями. Возврат первой ручной версии из снимка уже проверен.
- Выдать коллеге доступ на просмотр (Viewer) и получить подтверждение поиска тестовой ошибки в Grafana.
- В согласованное окно отключить VDS и проверить одно сгруппированное уведомление и письмо о восстановлении.
- После 18 декабря, с учётом задержки очистки Loki, проверить физическое удаление старых логов.

Исходная реализация — [PR #59](https://github.com/project-messenger/monorepo-app/pull/59);
исправление первого запуска Actions и кеш сборки — [PR #60](https://github.com/project-messenger/monorepo-app/pull/60).
