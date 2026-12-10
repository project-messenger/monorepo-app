# Общий dev-стенд

[KAN-47](https://project-group-11.atlassian.net/browse/KAN-47): контейнеризация;
[KAN-48](https://project-group-11.atlassian.net/browse/KAN-48): первый запуск на VDS и воспроизводимый HTTPS по IP.
Команды выполняются из корня монорепозитория. Нужны Docker с Compose и существующие сертификаты.
Локальная инфраструктура по-прежнему запускается через `pnpm infra:up`; это отдельный Compose-проект.

## Образ API

```sh
docker build -f apps/api/Dockerfile -t messenger-api:kan47 .
```

Контекст сборки — корень монорепозитория. В сборке используются Node.js `24.22.3-bookworm-slim`
и pnpm `9.15.0` из `packageManager`. Зависимости устанавливаются по `pnpm-lock.yaml`.
В финальном образе — собранный API и production-зависимости, включая скомпилированный `@app/shared`.
Сам пакет в репозитории продолжает отдавать TypeScript. Процесс запускается пользователем `node`, без pnpm,
dev-зависимостей и исходников API. Этот Dockerfile предназначен и для будущего production.

Compose получает готовый образ через `API_IMAGE`; сборки на VDS нет. В KAN-49 здесь будет образ GHCR
с полным SHA проверенного коммита. Конфигурация стенда должна браться из того же коммита.

### Первая доставка на VDS без registry (KAN-48)

VDS использует `linux/amd64`. На компьютере с ARM задайте платформу явно; сборка выполняется
локально, архив передаётся по настроенному SSH-подключению `slack-dev`.
Перед сборкой проверьте `git status --short`: образ с тегом SHA должен соответствовать этому коммиту.
Команды ниже выполняются в Bash из корня репозитория:

```bash
set -euo pipefail
revision=$(git rev-parse HEAD)
image="messenger-api:$revision"
archive="/tmp/messenger-api-$revision.tar.gz"
docker buildx build --platform linux/amd64 --load -f apps/api/Dockerfile \
  --label "org.opencontainers.image.revision=$revision" -t "$image" .
docker image inspect "$image" --format '{{.Os}}/{{.Architecture}} user={{.Config.User}}'
docker image save "$image" | gzip > "$archive"
shasum -a 256 "$archive"
scp "$archive" slack-dev:
ssh slack-dev "sha256sum messenger-api-$revision.tar.gz"
```

Сравните SHA-256 локального и переданного архива; они должны совпасть. Затем загрузите образ:

```bash
ssh -t slack-dev "sudo docker image load -i messenger-api-$revision.tar.gz"
ssh -t slack-dev "sudo docker image inspect '$image' --format '{{.Os}}/{{.Architecture}} user={{.Config.User}}'"
```

Результат проверки образа — `linux/amd64 user=node`. Если Docker на VDS требует sudo,
введите пароль в терминале SSH. Укажите полученный тег в `API_IMAGE` файла окружения стенда.
Загрузка образа не запускает API и не меняет работающие контейнеры; запуск стека — следующий шаг.
Для текущего API также нужны миграции БД (см. [README API](../apps/api/README.md#база-данных));
этот образ не применяет их автоматически.

## Первый запуск на подготовленном VDS

Стенд: `https://95.182.102.76`, Ubuntu, x86_64, 2 CPU / 4 ГБ RAM / 40 ГБ диска.
Административный доступ — `ssh slack-dev`, пользователь `admin`, sudo с паролем.
Docker/Compose и Certbot уже установлены; сертификат `slack-dev-ip` получен через webroot.
Для нового сервера сначала нужны Nginx на порту 80 и webroot `/var/lib/messenger-dev/acme`.
Выпуск сертификата (email владельца вводится в терминале):

```sh
sudo certbot certonly --webroot -w /var/lib/messenger-dev/acme \
  --ip-address 95.182.102.76 --preferred-profile shortlived --cert-name slack-dev-ip
```

Доставьте `deploy/dev/` и `apps/api/migrations/`, сохраняя относительные пути, например в
`/home/admin/kan48/source/`. Не передавайте локальные `.env` или весь рабочий каталог.
После загрузки API-образа запустите из доставленного каталога:

```sh
sudo bash deploy/dev/bootstrap.sh messenger-api:<полный-SHA> /home/admin/slack-dev-deploy.pub
```

Второй аргумент необязателен: это публичный ключ отдельного пользователя `deploy` для KAN-49.
Третий необязательный аргумент — готовый htpasswd-файл для Mailpit. Без него при первом запуске
bootstrap создаёт пароль `dev` и сохраняет его в `/etc/messenger-dev/mail-access` (доступ только через sudo).
При передаче готового хеша открытый пароль остаётся у владельца, вне Git.
Скрипт копирует конфигурацию и миграции в `/opt/messenger-dev/stack/`, генерирует случайный пароль
PostgreSQL в `/etc/messenger-dev/stack.env` с правами `600`, поднимает PostgreSQL/Redis, применяет
миграции и запускает API/Nginx/Mailpit. При повторном запуске существующие секреты сохраняются;
`API_IMAGE` в существующем env-файле обновляйте явно перед обновлением.
Старый проверочный Nginx заменяется в том же Compose-проекте `messenger-dev`; сертификаты и данные сохраняются.
Проверка API создаёт два временных подтверждённых аккаунта, проверяет HTTP, CORS/CSRF,
авторизованный Socket.IO и отключение при logout, затем удаляет только свои аккаунты.
Отдельно проверяются регистрация, доставка кода в Mailpit по SMTP и подтверждение email.
Ограничения браузера проверяются через локальный Next.js-прокси.

Certbot монтируется целиком: `TLS_CERTS_DIR=/etc/letsencrypt`, `TLS_CERT_PATH=live/slack-dev-ip`.
Поэтому ссылки из `live/` в `archive/` остаются рабочими. Продление обслуживает существующий
`snap.certbot.renew.timer`; bootstrap устанавливает [deploy hook](./dev/renew-nginx.sh),
который проверяет конфигурацию и делает reload работающего Nginx после успешного продления.
HTTP-путь `/.well-known/acme-challenge/` остаётся доступен без редиректа.

```sh
sudo certbot renew --cert-name slack-dev-ip --dry-run --run-deploy-hooks
systemctl list-timers snap.certbot.renew.timer
curl --fail https://95.182.102.76/api/health
```

Каталог `/opt/messenger-dev/https/` — прежняя проверочная конфигурация; для обновлений используйте
`/opt/messenger-dev/stack/`. Reload hook больше не обращается к старому Compose-файлу.

## Настройка и запуск вручную

1. Скопируйте [шаблон переменных](./dev/.env.example) **вне репозитория**, например в
   `/etc/messenger-dev/stack.env`, и ограничьте права: `chmod 600 /etc/messenger-dev/stack.env`.
2. Заполните `API_IMAGE`, IP в `API_DOMAIN` и пароль PostgreSQL. Никаких секретов в Git, аргументах сборки или образе.
3. Подготовьте существующий каталог `TLS_CERTS_DIR` с `fullchain.pem` (полная цепочка) и `privkey.pem`.
   Nginx монтирует его только для чтения. Для ACME-каталогов с символическими ссылками монтируйте весь каталог,
   содержащий и ссылки, и их цели, либо подготовьте отдельный каталог с копиями файлов.
   Права должны позволять master-процессу Nginx прочитать ключ, без общего доступа к нему.
4. Проверьте конфигурацию и запустите сервисы:

```sh
docker compose --env-file /etc/messenger-dev/stack.env -f deploy/dev/compose.yml config --quiet
docker compose --env-file /etc/messenger-dev/stack.env -f deploy/dev/compose.yml up -d --wait postgres redis
docker compose --env-file /etc/messenger-dev/stack.env -f deploy/dev/compose.yml run --rm migrate
docker compose --env-file /etc/messenger-dev/stack.env -f deploy/dev/compose.yml up -d --wait --wait-timeout 180
docker compose --env-file /etc/messenger-dev/stack.env -f deploy/dev/compose.yml ps -a
curl --fail https://95.182.102.76/api/health
```

Не выводите `docker compose config` без `--quiet`: развёрнутая конфигурация содержит пароль.
Переменные терминала имеют приоритет над `--env-file`; перед запуском проверьте, что в терминале нет
переменных от другого окружения. Обязательные пустые значения останавливают Compose до запуска.

| Переменная                     | Назначение                                                                        |
| ------------------------------ | --------------------------------------------------------------------------------- |
| `API_IMAGE`                    | Готовый образ API с тегом коммита; для локальной проверки — `messenger-api:kan47` |
| `API_DOMAIN`                   | IP (на стенде `95.182.102.76`) или имя, без схемы, порта и пути                       |
| `CORS_ORIGIN`                  | Один разрешённый origin локального фронтенда, например `http://localhost:3000`    |
| `POSTGRES_DB`, `POSTGRES_USER` | Имя базы и пользователь; обязательны                                              |
| `POSTGRES_PASSWORD`            | Обязательный пароль, без значения по умолчанию                                    |
| `TLS_CERTS_DIR`                | Абсолютный путь к существующему каталогу сертификата и ключа                      |
| `TLS_CERT_PATH`               | Подкаталог сертификата внутри `TLS_CERTS_DIR`; по умолчанию `.`                   |
| `ACME_WEBROOT`                | Webroot Certbot, на VDS `/var/lib/messenger-dev/acme`                              |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `MAIL_FROM` | Параметры выбранного SMTP-сервиса                       |
| `MAIL_AUTH_FILE`              | Файл хешей Basic Auth для общего Mailpit; по умолчанию `/etc/messenger-dev/mail.htpasswd` |
| `API_ENV_FILE`                | Необязательный файл секретов API; по умолчанию `/etc/messenger-dev/api.env`       |
| `HTTP_BIND`                    | По умолчанию `0.0.0.0`; для локальной проверки — `127.0.0.1`                      |
| `HTTP_PORT`, `HTTPS_PORT`      | По умолчанию `80`, `443`; тест использует `18080`, `18443`                        |

Внутренние адреса API: `postgres:5432`, `redis:6379`, HTTP-порт `3001`. Порты PostgreSQL, Redis и API
на хост не публикуются. PostgreSQL и Redis находятся в сети `backend` с `internal: true`.
API и Nginx находятся также в сети `edge`; API может обращаться к внешним сервисам.
Redis работает без пароля в изолированной сети и сохраняет AOF с синхронизацией раз в секунду.
Для всех сервисов включены Docker-логи `local`, `10m` × `3`; Loki/Grafana добавляются в KAN-50.

Nginx передаёт исходный путь и query string, заголовки HTTPS и WebSocket; polling Socket.IO тоже идёт в API.
`proxy_read_timeout=75s` должен превышать сумму `pingInterval + pingTimeout` сервера Socket.IO. Реальный API использует только WebSocket (ADR-0018);
проксирование polling остаётся доступно, но API отклоняет этот транспорт.
Docker DNS перечитывается после смены IP API. HTTP перенаправляется на стандартный HTTPS-порт 443.
При локальной проверке с нестандартным портом используйте HTTPS-адрес явно.

## Проверки, данные и остановка

```sh
docker compose --env-file /etc/messenger-dev/stack.env -f deploy/dev/compose.yml exec nginx nginx -t
docker compose --env-file /etc/messenger-dev/stack.env -f deploy/dev/compose.yml logs --tail 100 api nginx
docker compose --env-file /etc/messenger-dev/stack.env -f deploy/dev/compose.yml down
```

Compose-проект имеет фиксированное имя `messenger-dev`: обновления из разных каталогов используют те же
volumes `postgres_data` и `redis_data`. `down` и пересоздание контейнеров сохраняют данные.
Не применяйте `down --volumes` на стенде: это удаляет данные. Смена пароля в env-файле не меняет пароль
в уже созданной базе. Резервные копии volumes — отдельная эксплуатационная задача.

Healthcheck PostgreSQL проверяет готовность сервера, Redis — `PING`, API — ответ `/api/health` со статусом `ok`,
Nginx — собственный внутренний HTTP endpoint на неопубликованном порту 8080. Внешнюю доступность проверяйте
через HTTPS. `/api/health` пока показывает только работоспособность HTTP-процесса: подключение PostgreSQL
и Redis проверяются при старте API. После старта этот endpoint не выполняет запросы к зависимостям.
`restart: unless-stopped` восстанавливает завершившиеся процессы; статус `unhealthy` сам по себе не перезапускает
контейнер и не заменяет внешний мониторинг.

Повторяемая проверка на отдельном временном Compose-проекте (нужны также Bash, curl и OpenSSL):

```sh
bash deploy/dev/smoke-test.sh
```

Тест создаёт временный пароль и самоподписанный сертификат, дважды применяет миграции (проверяя повторный запуск),
проверяет два авторизованных тестовых клиента и реальный Socket.IO, запускает стек на loopback,
проверяет HTTPS/CORS, отсутствие публикации внутренних портов и сохранение данных после пересоздания.
Проверка polling и WebSocket использует временный HTTP-сервер в тестовом контейнере: это проверка
транспорта через Nginx, отдельно от проверки настоящего Socket.IO на API.
После теста удаляет только свой временный проект и его volumes. Существующие локальные сервисы не затрагивает.

## Подключение команды и ручная приёмка KAN-48

По согласованному пользователем режиму фронтенд на `http://localhost:3000` по умолчанию использует общий стенд.
Браузер обращается к локальному Next.js; тот пересылает `/api/*` и `/socket.io/*` на HTTPS VDS.
Прокси сохраняет завершающий слеш `/socket.io/`; автоматический trailing-slash redirect Next.js отключён,
чтобы upgrade доходил до настоящего Socket.IO. Cookie остаётся на localhost, действующие `Secure`, `HttpOnly`, `SameSite=Lax` и CSRF-защита API сохраняются.
Для всех разработчиков Origin одинаковый — их внешние IP в CORS не нужны. На стенде задан
`CORS_ORIGIN=http://localhost:3000`; `127.0.0.1` и другой порт считаются другими origin.

В актуальном фронтенде достаточно `pnpm dev:web`. Если сохранился старый `.env.local`, задайте
`NEXT_PUBLIC_API_URL=http://localhost:3000` и удалите локальный `API_PROXY_TARGET` либо задайте
`API_PROXY_TARGET=https://95.182.102.76`. Перезапустите Next.js.
Прямой `NEXT_PUBLIC_API_URL=https://95.182.102.76` обходит прокси и не подходит для браузерной сессии.

Полностью локальный режим сохранён: `API_PROXY_TARGET=http://localhost:3001`, затем
`pnpm infra:up`, `pnpm --filter api db:migrate`, `pnpm dev` — [подробнее](../apps/web/README.md#переменные-окружения).
Это разные базы и почтовые ящики; переключение не копирует данные между окружениями.

### Общая тестовая почта

[Mailpit](https://95.182.102.76/mail/) принимает SMTP от API (`SMTP_HOST=mailpit`, порт 1025).
Nginx защищает весь `/mail/`, включая API и WebSocket интерфейса, отдельной Basic Auth по HTTPS.
SMTP и HTTP-порты Mailpit не публикуются на хосте. Письма хранятся в volume `mailpit_data`,
ограничение — 5000 писем; пересоздание контейнера сохраняет ящик. Это тестовые письма:
доставка на настоящие адреса и внешний SMTP не включены.

Все участники с доступом к Mailpit видят общие коды и ссылки. Используйте тестовые аккаунты.
Пароль не хранится в Git. При настройке агентом доступ сохранён у владельца в
`~/.config/messenger-dev/mail-access.json` с правами `600`; на VDS передан только хеш в
`/etc/messenger-dev/mail.htpasswd`. Для самостоятельного bootstrap без готового хеша
доступ хранится на сервере в `/etc/messenger-dev/mail-access` и читается только через sudo в терминале.

### Проверка пользователем

Формы `/login` и `/register` пока содержат TODO подключения API; их реализация относится к задачам фронтенда.
Для проверки инфраструктуры из браузера используйте Swagger через локальный прокси:

1. Откройте `http://localhost:3000/api/docs`, проверьте `GET /api/health`.
2. Выполните `POST /api/auth/register` с уникальным тестовым email, именем и паролем.
3. Откройте защищённый Mailpit на VDS и найдите письмо по своему email.
4. Выполните `POST /api/auth/verify-email` с теми же email/паролем и кодом из письма.
5. Убедитесь, что `GET /api/auth/me` отвечает 200, включая после обновления страницы.
6. Выполните logout и проверьте, что `/me` отвечает 401.

Пользователь подтвердил, что выполнит ручную приёмку сам. Другие разработчики проверят стенд и инструкцию
при изучении PR; их проверка не считается уже выполненной. Подключение двух независимых браузеров/клиентов
и Socket.IO проверяется агентом отдельно; пользовательскую приёмку это не заменяет.

SSH-подготовка: отдельный `deploy`, ключ с ограничением `restrict`, каталог
`/opt/messenger-dev/incoming`. Проверка с компьютера владельца ключа:

```sh
ssh -i ~/.ssh/slack-dev-deploy deploy@95.182.102.76 'id; test -w /opt/messenger-dev/incoming'
```

Приватный ключ хранится только у владельца (`~/.ssh/slack-dev-deploy`), в Git его нет.
Права Docker/sudo этому пользователю пока не выдаются: ограниченная команда обновления и
GitHub Secrets относятся к KAN-49. Административный ключ не используется как ключ CI.


## Проверено агентом 2026-12-10

- На VDS API, PostgreSQL, Redis и Nginx — `healthy`; применены миграции.
- Внешний HTTPS `/api/health` без отключения проверки сертификата — `200`, `{"status":"ok"}`;
  CORS отвечает для `http://localhost:3000`, чужой Origin получает отказ CSRF.
- Два автоматизированных клиента вошли через настоящий API и подключили Socket.IO через публичный Nginx;
  logout отключил сокет только соответствующей сессии. Временные аккаунты удалены.
- `certbot renew --cert-name slack-dev-ip --dry-run --run-deploy-hooks` — `all simulated renewals succeeded`;
  новый hook выполнил `nginx -t` и reload.
- На хосте слушают публичные 22/80/443; API, PostgreSQL и Redis не публикуют порты.
- Отдельный ключ `deploy` принят, каталог `incoming` доступен для записи; `stack.env` недоступен admin без sudo.
- Локальный smoke-тест: миграции применяются повторно без ошибки, HTTPS/ACME, настоящий Socket.IO,
  polling/WebSocket-прокси на fixture, ротация логов всех сервисов, пересоздание API и сохранение PostgreSQL/Redis — `PASS`.

Дополнительно после согласования режима и Mailpit проверено агентом:

- На VDS Mailpit — `healthy`; API регистрирует аккаунт, доставляет код по SMTP и подтверждает email.
- `/mail/` без пароля — `401`; с отдельной авторизацией — `200`. Открытый пароль в Git не попадает.
- Настоящий Chrome на `http://localhost:3000`: регистрация — `202`, подтверждение email — `200`,
  `/me` — `200`, сессия сохраняется после обновления страницы; HttpOnly-cookie недоступна JavaScript.
- Авторизованный WebSocket проходит через Next.js и Nginx; logout — `204`, сокет отключается, `/me` — `401`.
- Локальный smoke-тест сохраняет также письма Mailpit после `down/up`.

Ручная проверка пользователя и последующая проверка коллегами на PR остаются отдельными шагами приёмки.
Образ API на стенде соответствует исходному коммиту `24f94bb43cb6237f8d59fb184ba5668703888d0f`;
исходники API в KAN-48 не менялись. Единая доставка образа и конфигурации по SHA вводится в KAN-49.

## Следующие подзадачи

- KAN-49: сборка/публикация образа, доставка конфигурации, повторы деплоя и откат. Перед запуском обновлённого API
  выполняется `compose run --rm migrate`; сам API не применяет миграции автоматически.
- KAN-50: Grafana, Loki, Alloy, внешний мониторинг и хранение логов 7 дней. Сейчас логи идут в stdout/stderr.
  Access log Nginx не содержит query string, заголовков и тела; диагностические error logs Nginx могут
  содержать URI запроса. Не передавайте секреты в URL; не логируйте токены и содержимое переписок в API.

Production получит отдельный `deploy/prod/` с собственными секретами, данными и фронтендом.
Решение по структуре и Nginx — [ADR-0013](../docs/adr/0013-shared-dev-environment.md).
