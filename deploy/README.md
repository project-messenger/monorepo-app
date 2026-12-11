# Общий dev-стенд

[KAN-47](https://project-group-11.atlassian.net/browse/KAN-47): контейнеризация;
[KAN-48](https://project-group-11.atlassian.net/browse/KAN-48): первый запуск на VDS и воспроизводимый HTTPS по IP.
[KAN-49](https://project-group-11.atlassian.net/browse/KAN-49): автоматический деплой и восстановление доставки.
[KAN-50](https://project-group-11.atlassian.net/browse/KAN-50): [логи и внешний мониторинг](#логи-и-внешний-мониторинг-kan-50).
Команды выполняются из корня монорепозитория. Нужны Docker с Compose и существующие сертификаты.
Локальная инфраструктура по-прежнему запускается через `pnpm infra:up`; это отдельный Compose-проект.

## Статус приёмки KAN-46 на 11 декабря 2026 года

Общий стенд установлен и работает. KAN-46 ещё не завершена: готовность реализации и ручная установка
не заменяют проверку автоматической доставки и оставшуюся эксплуатационную приёмку.

| Часть | Состояние | Что требуется для завершения |
| --- | --- | --- |
| KAN-47/48 | Образ, VDS, HTTPS, данные и доступ локального фронтенда проверены; ручная приёмка принята пользователем | Ревью общего PR |
| KAN-49 | Реализация проверена изолированно; автодеплой намеренно на паузе | После merge и успешного CI main — Actions → приватный GHCR → VDS, восстановление доставки, повтор старого запуска и административный откат |
| KAN-50 | Grafana/Loki/Alloy установлены; внешняя проверка включена, обе регулярные пробы успешны | Viewer-доступ и поиск ошибки коллегой, реальные уведомления об отказе/восстановлении и их группировка, фактическое удаление старых логов |

Пользователь подтвердил 11 декабря: Viewer-доступ и проверка коллегой выполняются после создания PR
и завершения проверок; полное отключение VDS требует отдельного согласованного окна.
Проверка retention возможна после 18 декабря с учётом задержки Compactor.
До merge и успешного CI main файл `/etc/messenger-dev/deploy-paused` сохраняется.

Ревью агентом всей ветки относительно `origin/main` (`4cfc185`) и замечания CodeRabbit разбираются
в [PR #59](https://github.com/project-messenger/monorepo-app/pull/59). Перед подготовкой PR повторно выполнены проверки:

```text
pnpm typecheck / pnpm lint / pnpm build: exit 0 (Turborepo cache)
web verify: 53 files passed, 283 tests passed; typecheck, lint, Prettier passed
api unit: 31 files passed, 247 tests passed
api e2e: 15 files passed, 259 tests passed; isolated PostgreSQL/Redis/Mailpit; db:check passed
deployment: typecheck/lint exit 0; Linux node:test 24 passed, 0 failed, 0 skipped
Docker smoke: KAN-47/48/50 smoke test passed; KAN-49: 7 PASS
OpenAPI + Orval: regenerated, no diff
actionlint 1.7.12 (without ShellCheck), bash -n, git diff --check: exit 0
VDS HTTPS: /api/ready 200; unauthenticated Grafana and Mailpit 401
```

Steiger потребовал повтор вне sandbox из-за `EMFILE`. Временное e2e-окружение агент сначала задал
с неверными SMTP-параметрами; после их исправления весь прогон прошёл без изменений кода.
Временные Docker-проекты и их volumes удалены. Браузерную приёмку в этом повторе не выполняли;
CI, CodeRabbit и ревью команды выполняются в PR. Эксплуатационные проверки из таблицы остаются открытыми.
Первый [CI PR #59](https://github.com/project-messenger/monorepo-app/actions/runs/48739396593) выявил
чувствительное к регистру сравнение CORS-заголовка в Docker smoke: HTTP/1.1 возвращает корректный
`Access-Control-Allow-Origin`. Проверка исправлена на сравнение имени без учёта регистра с точным значением origin;
шесть проверок вариантов заголовка и повторный полный Docker smoke прошли.

После первого ревью CodeRabbit исправлены атомарная запись watermark, подготовка и восстановление пары
`stack`/`stack.env`, запись ошибок до получения digest, проверки отсутствия вызова выбора SHA и диагностика очистки
интеграционного теста. `bootstrap` теперь пересоздаёт только Nginx для повторного применения шаблона.
Кэш сборки учитывает игнорируемые `.env*`; изменение такого файла проверено через Turbo dry run.
Для устранения коллизии с принятым ADR об аутентификации запись о dev-стенде получила свободный номер 0022.
2026-12-11 пользователь подтвердил принятие ADR-0019–0022; статусы в документах и индексе обновлены.
Отдельного круга согласования не требуется; обычное ревью PR и approve актуального коммита перед merge сохраняются.
Повторное ревью CodeRabbit коммита `22fd288` завершилось 11 декабря успешно, новых замечаний нет.

Регрессионная проверка воспроизвела запись токена приглашения в access log. Исправлен формат обоих публичных
server и маскирование пути, проверены обычный и другой регистр URI, HTTP-редирект, ответы 404 и upstream 502.
После исправления тест не находит токен ни в одном логе сервисов. Linux unit-тесты деплоя: `29 passed, 0 failed`;
все семь интеграционных сценариев — `PASS`. Отдельное внесение ошибки показало, что три ошибки очистки не скрывают
исходный отказ и не мешают реальному удалению всех трёх fixture-образов.
Полный bootstrap на VDS в этом повторе не запускался. Исправления этого ревью ещё требуют доставки на VDS;
текущая ручная установка `a70c8d0` остаётся на паузе автодеплоя.

## Образ API

```sh
docker build -f apps/api/Dockerfile -t messenger-api:kan47 .
```

Контекст сборки — корень монорепозитория. В сборке используются Node.js `24.22.3-bookworm-slim`
и pnpm `9.15.0` из `packageManager`. Зависимости устанавливаются по `pnpm-lock.yaml`.
В финальном образе — собранный API и production-зависимости, включая скомпилированный `@app/shared`.
Сам пакет в репозитории продолжает отдавать TypeScript. Процесс запускается пользователем `node`, без pnpm,
dev-зависимостей и исходников API. Этот Dockerfile предназначен и для будущего production.

Compose получает готовый образ через `API_IMAGE`; сборки на VDS нет. Автодеплой использует образ GHCR
с полным SHA проверенного коммита и фиксирует digest. Конфигурация стенда берётся из того же коммита.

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

Команды ниже требуют подготовленного хоста. На новом VDS сначала выполните
[bootstrap](#первый-запуск-на-подготовленном-vds): он создаёт `MAIL_AUTH_FILE` (htpasswd для Mailpit)
и пароль Grafana через `prepare-monitoring.sh`. Одного env-файла недостаточно: Nginx не запускается без
существующего htpasswd, Grafana — без читаемого файла пароля. При своих путях предоставьте эти файлы
заранее; секреты не копируются из Git.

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
Для всех сервисов включены Docker-логи `local`, `10m` × `3`; Alloy передаёт их в Loki,
поиск доступен в Grafana. Сеть `monitoring` внутренняя; порты Grafana, Loki и Alloy не публикуются.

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
Отдельный `/api/ready` проверяет PostgreSQL и Redis при запросе, общий таймаут — 2 секунды;
внешний мониторинг использует его. Docker healthcheck API остаётся проверкой HTTP-процесса.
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
Краткая памятка по выбору режима и работе с миграциями — в [корневом README](../README.md#что-команде-важно-знать-об-api-и-бд).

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

По указанию пользователя от 2026-12-10 ручная приёмка и проверки команды считаются завершёнными.
Это решение пользователя о приёмке, а не утверждение о дополнительных прогонах агентом.
Автоматическая цепочка Actions → GHCR → VDS после merge проверяется отдельно.

SSH-подготовка: отдельный `deploy`, ключ с ограничением `restrict`, каталог
`/opt/messenger-dev/incoming`. Проверка с компьютера владельца ключа:

```sh
ssh -i ~/.ssh/slack-dev-deploy deploy@95.182.102.76 'id; test -w /opt/messenger-dev/incoming'
```

Приватный ключ хранится у владельца (`~/.ssh/slack-dev-deploy`) и в GitHub Actions Secret `DEV_SSH_KEY`, в Git его нет.
Прямой доступ к Docker пользователю не выдаётся. KAN-49 добавляет только фиксированную sudo-команду
обновления без аргументов. Административный ключ не используется как ключ CI.

## Автоматический деплой KAN-49

**Статус KAN-49: открыта.** Реализация прошла локальные и изолированные интеграционные проверки;
эксплуатационная приёмка Actions → GHCR → VDS и восстановления доставки выполняется после merge в main.

Схема согласована пользователем и зафиксирована в принятом [ADR-0020](../docs/adr/0020-shared-dev-deployment.md).
Workflow [deploy-dev.yml](../.github/workflows/deploy-dev.yml) запускается после успешного push-CI main,
по расписанию раз в 15 минут и вручную с main. PR не запускает деплой. Расписание GitHub может задерживаться;
для неактивного публичного репозитория GitHub может отключить scheduled workflows.
Выбирается последний успешный push-CI main по `run_number`, а не по времени завершения/повтора.
Если новый main ещё не проверен или CI упал, используется последний успешно проверенный коммит.

Actions собирает API `linux/amd64`, публикует
`ghcr.io/project-messenger/monorepo-app-api:<полный-SHA>` и подключается отдельным SSH-ключом.
Существующий SHA-тег не пересобирается. Не перезаписывайте и не удаляйте SHA-теги, нужные для отката.
На VDS фиксированная команда самостоятельно повторяет выбор проверенного SHA, скачивает образ,
проверяет revision label, закрепляет digest и получает конфигурацию и миграции из того же коммита.
Если за время сборки выбран более новый проверенный main, его образ может ещё отсутствовать:
текущий запуск завершится ошибкой, следующий запуск/сверка доставит актуальную версию.

Порядок: блокировка → получение и проверка версии → PostgreSQL/Redis ready → миграции →
обновление стека → ready всех сервисов → `nginx -t` и reload → внешний HTTPS и проверка образа API.
Ошибка миграции останавливает запуск нового API. После ошибки health автоматического отката нет:
миграции уже могли изменить схему. Повторный запуск повторяет миграции безопасным migrator Drizzle.
Скрипт [reconcile.sh](./dev/reconcile.sh) повторяет SSH до пяти раз с паузой 30 секунд;
после долгого отключения VDS помогает расписание. Временные файлы ключа и known_hosts
создаются в отдельном каталоге с ограниченными правами и удаляются при завершении скрипта.
Блокировка на сервере продолжает защищать стек и после потери SSH; watermark не допускает старую версию.
Короткий перерыв API при пересоздании допустим; zero-downtime здесь не реализован.

### Конфигурация адресов

| Параметр | Где задаётся | Значение |
| --- | --- | --- |
| SSH-хост VDS | Repository variable `DEV_SSH_HOST` в GitHub Actions | IPv4 или DNS-имя без пользователя, протокола и порта; для текущего VDS — `95.182.102.76` |
| URL проверки деплоя | `healthUrl` в `/etc/messenger-dev/deploy.json` на VDS | Полный HTTPS URL, например `https://95.182.102.76/api/health` |

Actions передаёт `DEV_SSH_HOST` в `reconcile.sh` как `DEPLOY_HOST`. Учётная запись `deploy`, удалённая
sudo-команда без аргументов и `StrictHostKeyChecking=yes` фиксированы. При смене VDS администратор
также обновляет предварительно проверенные ключи в `DEV_SSH_KNOWN_HOSTS`. Пустой хост, SSH-опции,
подмена пользователя и shell-синтаксис отклоняются до создания временных файлов и подключения.

Шаблон серверного файла — [`dev/deploy.example.json`](./dev/deploy.example.json); домен в нём нужно заменить.
Файл должен быть обычным, принадлежать root и иметь права `600` (допустимы `400`); каталог
`/etc/messenger-dev` — принадлежать root и не разрешать запись группе/остальным (при настройке — `700`).
Symlink для файла или каталога запрещён. URL должен использовать HTTPS без credentials, query и fragment.
Файл читается заново при каждом деплое и откате из фиксированного пути; отсутствующая или неверная
конфигурация останавливает запуск до обращений к GitHub/Docker. Значение по умолчанию отсутствует.
Переменные окружения, аргументы SSH-пользователя и файлы из checkout URL не переопределяют.

### Однократная настройка

Выполняет администратор после ревью файлов; секреты вводятся в терминале, без чата и Git.

1. Подготовить на **хосте VDS** Node.js 24 LTS (не ниже 24.12) по `/usr/bin/node`, Git, `flock`
   (util-linux), Docker/Compose и curl. Node.js внутри API-контейнера не заменяет интерпретатор на хосте.
   Доставить `deploy/dev/deploy.mts`, `deploy.example.json` и `install-deploy.sh` в каталог admin.
   При первой настройке создать серверную конфигурацию (при повторной сохранить существующий файл):

   ```sh
   sudo install -d -o root -g root -m 700 /etc/messenger-dev
   sudo install -o root -g root -m 600 /путь/deploy.example.json /etc/messenger-dev/deploy.json
   sudoedit /etc/messenger-dev/deploy.json
   ```

   Указать настоящий `healthUrl`, затем выполнить `sudo bash /путь/install-deploy.sh`.
   Установщик проверяет Node.js, наличие Git/`flock` и доверенную конфигурацию, ставит
   root-owned TypeScript-скрипт и wrapper вне checkout, проверяет sudoers через `visudo`.
   Скрипт использует только встроенные модули Node.js; сборка, pnpm и npm-пакеты на VDS не нужны.
2. Войти на VDS и выполнить `sudo docker login ghcr.io -u <владелец-токена>`.
   Ввести отдельный PAT classic с `read:packages`, имеющий доступ к приватному пакету организации
   (при необходимости одобрение/SSO). Токен хранится только в root Docker config. Не использовать admin SSH-ключ в CI.
3. В GitHub Actions Secrets репозитория задать `DEV_SSH_KEY` — отдельный существующий ключ
   `~/.ssh/slack-dev-deploy`, и `DEV_SSH_KNOWN_HOSTS` — предварительно проверенные ключи выбранного хоста.
   В Repository variables задать `DEV_SSH_HOST` (см. таблицу выше); workflow не принимает адрес через inputs.
   Не использовать `StrictHostKeyChecking=no` и непроверенный `ssh-keyscan` во время workflow.
4. Первый опубликованный пакет GHCR оставить **Private**, проверить связь с этим репозиторием и права Actions
   на публикацию. GHCR впервые создаёт пакет приватным; запрет организации на создание пакета потребует её администратора.
5. После merge файлов KAN-47–49 в main дождаться успешного CI и workflow `Deploy shared dev`.
   До merge workflow_run/расписание не активны. Ручной запуск также разрешён только с main.

Проверка прав (без запуска деплоя):

```sh
ssh -i ~/.ssh/slack-dev-deploy deploy@95.182.102.76 'sudo -n -l; test ! -r /etc/messenger-dev/stack.env; test ! -w /usr/local/lib/messenger-dev/deploy.mts; test ! -w /opt/messenger-dev/stack'
```

`deploy` не входит в docker/sudo-группы; sudo разрешает ровно wrapper без аргументов.
Он не принимает путь, URL, образ, SHA или shell от вызывающего. Обновление самого доверенного скрипта —
повторная установка администратором после ревью, отдельно от автодеплоя.
При переходе с Python сначала установить Node.js, подготовить `deploy.json` и переустановить доверенную команду; существующие
releases, метаданные, watermark и файл блокировки сохраняются. Python для деплоя больше не требуется;
системный Python не удалять. На текущем VDS переход выполнен 2026-12-11: Node.js `24.22.3`
установлен в `/usr/bin/node` из соответствующего `linux/amd64` API-образа, доверенная команда переустановлена.
Рабочий checkout KAN-48 при первой успешной доставке сохраняется в `stack-kan48`;
`stack` становится ссылкой на `/opt/messenger-dev/releases/<SHA>`, Certbot hook продолжает работать.

### Диагностика и откат

Actions Summary показывает выбранный SHA, подтверждённый сервером SHA и результат проверок.
На сервере (через admin/sudo):

```sh
sudo cat /var/lib/messenger-dev/current.json
sudo cat /var/lib/messenger-dev/attempt.json
sudo cat /var/lib/messenger-dev/watermark
sudo docker compose --env-file /etc/messenger-dev/stack.env -f /opt/messenger-dev/stack/deploy/dev/compose.yml ps -a
sudo docker compose --env-file /etc/messenger-dev/stack.env -f /opt/messenger-dev/stack/deploy/dev/compose.yml logs --tail 100 api nginx
```

`current.json` — последний успешно подтверждённый деплой; `attempt.json` — последняя попытка, включая ошибку.
Выбранный SHA записывается со статусом `preparing` до получения образа; при отказе этого этапа сохраняются
`status=failed` и `phase=preparation`, digest ещё может отсутствовать. Watermark заменяется атомарно
только после успешной записи временного файла в том же каталоге.
После неудачного обновления контейнеры могут уже использовать новую версию; сверяйте также `docker inspect`.
До первого успешного автоматического деплоя этих файлов может не быть. При 401 от GHCR проверить срок и права PAT;
при ошибке API GitHub — доступность/rate limit; при SSH — Secret, host keys и сеть.
Повторы и расписание не исправляют неверные секреты или ошибки миграции.
Одна внешняя команда ограничена 10 минутами. При потере Docker-клиента контейнер миграций
`messenger-dev-migrate` может продолжать работу; фиксированное имя запрещает запуск второго migrator.
Перед повтором проверить его состояние и завершение, не удалять работающий контейнер вслепую.

Для отката сначала проверить совместимость прежнего API с уже применёнными миграциями.
Затем выбрать **ранее успешно развёрнутый** SHA из `/var/lib/messenger-dev/<SHA>.json`:

```sh
sudo env -i PATH=/usr/bin:/bin HOME=/root /usr/bin/node /usr/local/lib/messenger-dev/deploy.mts rollback <полный-SHA>
```

Команда создаёт `/etc/messenger-dev/deploy-paused`, применяет сохранённые конфигурацию и digest и проверяет результат.
Автодеплой при паузе завершится явной ошибкой. Схема БД назад не откатывается, volumes не удаляются.
Watermark сохраняется: после исправления вернуть автоматическую доставку можно так:

```sh
sudo rm /etc/messenger-dev/deploy-paused
sudo /usr/local/sbin/messenger-dev-deploy
```

Первая доставка с KAN-48 не имеет сохранённых метаданных автоматического отката: сохранённый каталог
`stack-kan48` и прежний образ доступны администратору для ручного восстановления с проверкой совместимости БД.
История releases/образов пока не удаляется автоматически; контролируйте `df -h` и `docker system df`.
Не используйте очистку volumes на общем стенде.

### Проверки KAN-49

```sh
pnpm verify:deploy
bash -n deploy/dev/install-deploy.sh
bash -n deploy/dev/reconcile.sh
# Requires a built API image and Docker; uses a separate temporary project.
KAN49_TEST_IMAGE=messenger-api:kan47 node deploy/dev/integration-test.mts
```

Нужен Node.js 24 LTS (не ниже 24.12). `verify:deploy` проверяет типы (`tsc`), код (`oxlint`)
существующими инструментами пакета API и запускает встроенный `node:test`. Новых npm-зависимостей нет.
Тест настоящей блокировки требует Linux с `flock`. На macOS выполнить типы и линтер локально,
а unit-тесты — в Linux-контейнере уже собранного API-образа:

```sh
pnpm typecheck:deploy && pnpm lint:deploy
docker run --rm --entrypoint node -v "$PWD:/workspace:ro" -w /workspace \
  messenger-api:kan47 --test deploy/dev/deploy.test.mts deploy/dev/reconcile.test.mts
```

Обе проверки включены в Monorepo CI; CI предварительно собирает образ API для интеграционного теста.
Unit-тесты проверяют выбор SHA и отказы через подменённые команды. Интеграционный тест выполняет
настоящие Git/Compose, миграции, HTTPS, отказ HTTPS и успешный повтор той же версии,
смену образа/конфигурации, откат, отказ migrator и
восстановление полностью остановленного стека с проверкой данных PostgreSQL/Redis/Mailpit.
GitHub API и доставка GHCR в нём заменены локальными fixtures; общий VDS не затрагивается.
Тест сам удаляет свой временный проект, volumes и fixture-образы. Порты по умолчанию — 18090/18453;
можно переопределить `KAN49_TEST_HTTP_PORT` и `KAN49_TEST_HTTPS_PORT`.
Во всех CLI-вызовах деплоя и отката системный `flock` удерживает блокировку до завершения worker.
Конфигурация и миграции извлекаются через Git после проверки дерева: разрешены только обычные файлы
в двух заданных каталогах, symlinks и submodules отклоняются. Загруженные скрипты не исполняются.
Проверки конфигурации покрывают HTTPS URL из файла, попытки подмены окружением, права/владельца,
symlink, отсутствие/ошибки JSON, а также DNS/IPv4 SSH-хост и отклонение инъекций. Интеграционный
тест записывает URL в отдельный fixture-файл и меняет его для сценария отказа HTTPS.
Для приёмки после merge необходимы успешный Actions-деплой,
повтор старого запуска без возврата версии, временный запрет SSH/отключение VDS и автоматическое
восстановление актуальной версии без нового коммита, сохранность данных и административный откат.
Полное отключение VDS для проверки внешних уведомлений относится к KAN-50.

Проверено агентом 2026-12-11 после выноса адресов в конфигурацию:

- Типы и oxlint — exit 0; `node:test` в Linux-контейнере — 24 passed, 0 failed, 0 skipped.
- Семь Docker-сценариев KAN-49 с URL из fixture-файла — `PASS`, exit 0.
- Отдельная проверка в Linux-контейнере: root читает фиксированный файл вопреки подставленному окружению;
  чужой владелец файла/каталога отклоняется; процесс UID 65534 не может изменить/заменить конфигурацию
  или запустить привилегированный деплой. Все три проверки — `PASS`.
- `actionlint 1.7.12` (без ShellCheck), `bash -n` и `git diff --check` — exit 0.
- На этом этапе GitHub variable и серверный файл ещё не создавались; VDS и реальная цепочка Actions → GHCR → VDS не проверялись.
  Последующая установка описана в [приёмке VDS 11 декабря](#установка-на-vds-2026-12-11).

Проверено агентом 2026-12-11 после переноса на TypeScript:

- Типы и oxlint — exit 0; `node:test` в Linux-контейнере — 19 passed, 0 failed, 0 skipped.
  Сохранены прежние сценарии, добавлены проверки дерева релиза, аргументов wrapper и входных данных.
- Все семь Docker-сценариев KAN-49 — `PASS`; KAN-47/48/50 smoke — exit 0, включая мониторинг и readiness.
  Использован существующий API-образ `messenger-api:kan50-test`; код приложения не менялся.
- `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm test` — exit 0; API — 247 тестов, web — 283.
  Первый lint получил `EMFILE` в sandbox; повтор вне sandbox прошёл без изменений настроек.
- `actionlint 1.7.12` (без ShellCheck), `bash -n` и `git diff --check` — exit 0.
- VDS, Actions/GHCR и API e2e в рамках этого этапа переноса не проверялись; серверная команда тогда ещё не была переустановлена.

Проверено агентом 2026-12-10 для прежней Python-реализации KAN-49 (история проверок):

- 15 тестов — `Ran 15 tests ... OK` локально и на Python 3.12.3 VDS, включая конкурентные вызовы с настоящим flock,
  повторы SSH после временного отказа, завершение после пяти отказов, отсутствие ложного подтверждения SHA
  и удаление временных файлов ключа. SSH в этих тестах заменён fixture-командой.
- Интеграционный тест на локальном Docker — exit 0: смена образа и конфигурации с настоящими миграциями/HTTPS,
  запрет старого SHA через Git ancestry, откат с паузой, восстановление остановленного стека без потери
  PostgreSQL/Redis/Mailpit и отказ migrator с сохранением прежнего API, а также ошибка HTTPS и
  успешный повтор той же версии — все семь сценариев `PASS`.
  GitHub API и доставка образа в этой проверке заменены локальными fixtures; GHCR и планировщик Actions не проверены.
- `actionlint 1.7.12` — exit 0 (без ShellCheck: он не установлен); `bash -n` и `git diff --check` — exit 0.
- `pnpm typecheck`, `pnpm lint`, `pnpm build` — exit 0. Первый lint в sandbox завершился `EMFILE` в Steiger;
  повтор вне sandbox прошёл без изменений кода.
- Перед подготовкой общего PR KAN-47–49: `pnpm --filter web verify` — 53 файла, 283 теста, typecheck,
  lint и форматирование прошли; `pnpm --filter api test` — 30 файлов, 241 тест прошёл.
  SMTP-тест API сначала получил `EPERM` из-за sandbox; повтор вне sandbox прошёл без изменений кода.
- Команда установлена на VDS; `sudo -n -l` разрешает deploy только wrapper без аргументов.
  Чтение secrets, запись helper/stack, Docker, произвольный sudo и аргументы wrapper недоступны.
- Реальный запрос с VDS выбирает последний успешный main: `4cfc185606e6824d839dd0aa9ecf682d94e41441`.
- `DEV_SSH_KNOWN_HOSTS` настроен агентом. Пользователь вручную добавил `DEV_SSH_KEY` через GitHub UI;
  `gh secret list` подтверждает наличие обоих имён. Значение Secret агент не читал;
  его корректность для SSH из Actions будет проверена при первом деплое.
- Пользователь создал PAT classic для чтения GHCR и ввёл его через скрытый запрос в терминале IDE;
  `sudo -H docker login ghcr.io -u ktlog` на VDS завершился успешно (`Login Succeeded`, exit 0).
  Учётные данные сохранены для root в `/root/.docker/config.json`; права каталога закреплены как `700`,
  файла — `600`. Docker хранит токен без шифрования; доступ ограничен root. Токен в Git и чат не передавался.
  Публикация/скачивание приватного пакета, полный Actions-деплой, восстановление после отключения VDS
  и настоящий откат пока не проверены. KAN-49 не считается принятой до этих проверок.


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

Ручная приёмка принята по указанию пользователя от 2026-12-10; дополнительных прогонов агентом это не означает.
На этапе KAN-48 образ API на стенде соответствовал исходному коммиту `24f94bb43cb6237f8d59fb184ba5668703888d0f`;
исходники API в KAN-48 не менялись. Единая доставка образа и конфигурации по SHA вводится в KAN-49.

## Следующие подзадачи

- KAN-49: после первой публикации проверить скачивание приватного образа VDS,
  после merge проверить автоматический деплой,
  восстановление доставки и откат по разделу выше. Сам API не применяет миграции автоматически.
- KAN-50: конфигурация Grafana, Loki, Alloy и хранение логов 7 дней подготовлены;
  установка на VDS и настройка Grafana Cloud описаны ниже. Логи сервисов идут в stdout/stderr.
  Access log Nginx не содержит query string, заголовков и тела; токены в `/api/invitations/by-token/...`
  заменяются на `[redacted]`, включая пути с другим регистром. Безопасный формат задан в каждом публичном
  server, чтобы переопределить стандартный `main` log образа. Для маршрутов с токенами Nginx error log
  отключён: его исходный URI нельзя отредактировать форматом access log; диагностика API остаётся в логах приложения.
  Остальные диагностические error logs Nginx могут содержать URI запроса. Не передавайте секреты в URL
  других маршрутов; не логируйте токены и содержимое переписок в API.

Production получит отдельный `deploy/prod/` с собственными секретами, данными и фронтендом.
Решение по структуре и Nginx — [ADR-0022](../docs/adr/0022-shared-dev-environment.md).

## Логи и внешний мониторинг KAN-50

Схема и ограничения — [ADR-0021](../docs/adr/0021-shared-dev-monitoring.md).
На VDS запускаются Grafana `13.4.0`, Loki `3.7.11` и Alloy `v1.22.1`.
Alloy читает Docker API и собирает только контейнеры своего Compose-проекта, в том числе после пересоздания.
Метки: `service` (имя сервиса Compose) и `environment="dev"`. Логи приложений не отправляются в Grafana Cloud.
Alloy имеет доступ к Docker socket: монтирование `:ro` не ограничивает методы Docker API.
Это доверенный административный контейнер; пользователь `deploy` доступа к socket не получает.

Loki хранит данные в `loki_data`, Grafana — пользователей и настройки в `grafana_data`,
Alloy — позиции чтения в `alloy_data`. Срок хранения — `168h`; включены Compactor и его постоянный каталог.
Удаление физических chunks асинхронно и учитывает цикл compaction и задержку удаления (по умолчанию 2 часа),
а поиск ограничен последними 7 днями. Это срок хранения, а не ограничение объёма диска.
Контролируйте `df -h` и `docker system df`; не очищайте volumes для освобождения места.
Лимиты RAM: Loki 768 МБ, Grafana 512 МБ, Alloy 256 МБ; это ограничения, а не резервирование памяти.

### Подготовка и доставка

Перед первым запуском новой конфигурации администратор выполняет из доставленного checkout:

```sh
sudo bash deploy/dev/prepare-monitoring.sh
```

Скрипт один раз генерирует `/etc/messenger-dev/grafana-admin-password`, сохраняет существующее значение
и устанавливает владельца `472:472`, права `400`; родительский каталог остаётся root-only.
Bootstrap вызывает его автоматически. Автодеплой загруженные shell-скрипты не исполняет:
для существующего VDS эту подготовку нужно выполнить **до** доставки новой конфигурации.
Логин Grafana — `admin`; пароль администратор читает через sudo только в своём терминале и передаёт вне Git/чата.
Переменная `GRAFANA_ADMIN_PASSWORD_FILE` меняет путь к файлу; Grafana должна иметь право его прочитать.
После первого входа пароль хранится в БД Grafana: изменение файла не меняет пароль существующего пользователя.
Для команды создайте отдельные учётные записи с ролью Viewer; самостоятельная регистрация и анонимный вход выключены.

Конфигурация `deploy/dev/monitoring/` доставляется вместе с Compose обычным механизмом KAN-49.
Новый API-образ должен содержать `/api/ready`; `/api/health` сохраняет прежний контракт.
При самостоятельном запуске используйте команды из раздела «Настройка и запуск вручную» после подготовки пароля.
Для локального теста задайте `GRAFANA_PUBLIC_PORT=:18443` (на VDS переменная пустая).

### Как найти ошибку

Откройте `https://95.182.102.76/grafana/`, войдите и выберите Explore → Loki.
Задайте время сбоя в time picker и запрос, например:

```logql
{environment="dev", service="api"} |~ "(?i)error|exception|failed"
```

Другие сервисы: `postgres`, `redis`, `nginx`, `mailpit`, `grafana`, `loki`, `alloy`.
Для ответа readiness с ошибкой: `{service="nginx"} |= "/api/ready 503"`.
Запись тестовой ошибки можно получить запросом к уникальному несуществующему пути,
например `/KAN50-probe-<дата-время>`; API отвечает 404, Nginx записывает путь и статус.
Другой разработчик находит `{service="nginx"} |= "KAN50-probe-<дата-время>"` в согласованном диапазоне времени.
Не используйте секреты или данные пользователей в тестовом пути.

### Внешняя проверка и email

Владелец создаёт бесплатный аккаунт и стек [Grafana Cloud](https://grafana.com/auth/sign-up/create-user/).
Перед сохранением проверок проверьте оценку использования и лимиты своего плана; платные опции не включайте автоматически.
Включите Testing & synthetics → Synthetics. Параметры проверки, выбранные пользователем:

| Параметр | Значение |
| --- | --- |
| Тип / имя | HTTP / `messenger-dev-ready` |
| Метод / URL | GET `https://95.182.102.76/api/ready` |
| Проверка ответа | Строго 200; тело соответствует `"status"\s*:\s*"ok"` |
| TLS | Проверка сертификата включена |
| Интервал / timeout | 180 с / 5 с |
| Точки | Две доступные публичные точки в разных регионах |
| Метки | `environment=dev`, `service=messenger-dev` |
| Failed Checks | 3 из 6 за 10 минут |

Создайте Email contact point с согласованным владельцем адресом; адрес и токены не коммитятся.
В текущем Cloud-стеке получатель должен быть участником организации. Пользователь выбрал почту регистрации
аккаунта и подтвердил получение тестового письма; другой адрес был отклонён проверкой членства.
Оставьте отправку resolved-уведомлений включённой. Отправьте тест contact point и проверьте получение письма.
Notification policy: matcher `namespace=synthetic_monitoring`, дополнительно `environment=dev`;
проверьте фактические labels в See labels (старые tenants могут использовать `label_environment`).
Group by — `environment`, `service`, без `probe`, чтобы точки проверки не создавали отдельные письма.
Начальные интервалы: group wait 30 с, group interval 5 минут, repeat interval 24 часа.
Группировка уведомлений объединяет повторы одной продолжающейся аварии, но не создаёт отдельную запись
в системе управления инцидентами. Новый сбой после восстановления — новое уведомление.
При необходимости контроля продления короткого IP-сертификата добавьте TLS alert с порогом 24 часа.

Два пробника × одна проверка каждые 180 с — около 28 800 запусков за 30 дней; это оценка количества запусков,
не обещание бесплатности для любого плана. Документация: [HTTP check](https://grafana.com/docs/grafana-cloud/observe-and-act/testing/synthetic-monitoring/create-checks/checks/http/),
[per-check alerts](https://grafana.com/docs/grafana-cloud/observe-and-act/testing/synthetic-monitoring/configure-alerts/configure-per-check-alerts/),
[группировка уведомлений](https://grafana.com/docs/grafana/latest/alerting/fundamentals/notifications/group-alert-notifications/).

Пользователь подтвердил создание проверки и сохранение группировки. После установки нового API на VDS
2026-12-11 агент включил существующую проверку `messenger-dev-ready` (ID `102922`): две точки,
интервал 180 с. Результаты доступны в [Grafana Cloud](https://lavendermantel2130.grafana.net/a/grafana-synthetic-monitoring-app/checks/102922/dashboard).
При первом запуске Cloud вернул HTTP 200, но проверка тела упала из-за лишнего пробела в конце regexp.
Агент убрал пробел; предварительный Test с правильным выражением успешно выполнен из NorthCalifornia
и Frankfurt; затем обе регулярные пробы завершились успешно. Первоначальные ошибки regexp не являются
проверкой полного отключения VDS.
Отдельную внешнюю проверку Socket.IO пока отложили: HTTP readiness не проверяет WebSocket через Nginx.
Проверки авторизованного Socket.IO уже есть в `verify-api.mjs` и e2e, но постоянно снаружи не выполняются.

### Если стенд недоступен

При 503 от API откройте локальную Grafana и логи за время сбоя; проверьте PostgreSQL/Redis.
При timeout всего VDS локальная Grafana тоже недоступна: результаты внешних проверок и история алерта
остаются в Grafana Cloud. Причину отключения хоста проверяйте в панели/консоли хостинга.
После восстановления доступны сохранённые локальные логи; последние записи при аварии могли потеряться.
Для просмотра логов во время полного отключения хоста нужно отдельное внешнее хранилище; здесь его нет.

Через административный SSH проверьте `uptime`, `free -h`, `df -h`,
`sudo journalctl -k -b` (например, OOM) и `sudo journalctl -u docker --since '30 minutes ago'`.
ОС и kernel journal не собираются Alloy в этой конфигурации; Docker-логи не гарантируют причину выключения VDS.
При восстановлении без нового commit доставка KAN-49 повторится по расписанию.

### Проверки и приёмка

`KAN47_TEST_IMAGE=messenger-api:kan50-test bash deploy/dev/smoke-test.sh` проверяет HTTPS и авторизацию Grafana,
реальную доставку тестового Nginx-лога через Alloy в Loki, поиск через Grafana, отсутствие публикации внутренних
портов, readiness при остановке PostgreSQL/Redis и восстановлении, сохранение логов и аккаунта Grafana после down/up.
Тест использует отдельный проект и удаляет только его volumes. Этот сценарий добавлен в CI перед проверками KAN-49.
Команды валидации: `grafana/loki:3.7.11 -config.file=... -verify-config` и
`grafana/alloy:v1.22.1 validate ...` (с соответствующими bind mounts).

На настоящем стенде после настройки: успешный check; тест email; согласованное отключение VDS на время,
достаточное для срабатывания алерта; одно сгруппированное уведомление; включение VDS и resolved-письмо;
проверка сохранности логов и поиск тестовой ошибки коллегой. Полное выключение требует возможности включить
сервер из панели хостинга: SSH после выключения недоступен. Семидневное фактическое удаление логов требует
длительного наблюдения; локальный тест проверяет конфигурацию retention и сохранение данных при перезапуске.
KAN-50 остаётся открытой до проверки коллегой, приёмки реальных уведомлений и группировки,
а также фактического удаления логов по сроку хранения.

### Установка на VDS 2026-12-11

Агент собрал `linux/amd64` API-образ из коммита `a70c8d0dbf3a4f7d11297f25bb89e4a57ee23016`;
образ и `deploy/dev/` с миграциями доставлены по SSH с совпавшими SHA-256. Секреты окружения
и существующие данные сохранены. На сервере проверены архитектура, `user=node`, revision label и ID образа.
Конфигурация находится в `/opt/messenger-dev/releases/<SHA>`, `stack` указывает на этот релиз;
прежний каталог сохранён как `stack-kan48`. В GitHub задана variable `DEV_SSH_HOST`.
Grafana-пароль создан только на VDS, в Git/чат не передавался; `deploy.json` принадлежит root, права `600`.

Вывод административной приёмки:

```text
PASS: pinned API, migrations, matching configuration, HTTPS and /api/ready
PASS: Grafana is available over HTTPS and requires authentication
PASS: Nginx Docker log reaches Alloy, Loki and authenticated Grafana search
PASS: registration, SMTP delivery to Mailpit and email verification
PASS: HTTP/CORS/CSRF, two independent authenticated clients, real Socket.IO and logout disconnect
PASS: internal ports are unpublished and bounded Docker logging is preserved
PASS: PostgreSQL/Redis data, Grafana authentication and collected Loki logs survive stack restart
```

Независимые HTTPS-запросы подтвердили `/api/ready` → `200 {"status":"ok"}` и
`/grafana/api/user` без авторизации → `401`. Временные PostgreSQL/Redis-пробы удалены.
Протокол на VDS: `/home/admin/kan50-a70c8d0/acceptance.log` и `acceptance.json` (права `600`, без секретов);
root-копия метаданных — `/var/lib/messenger-dev/manual-installation.json`.

Это ручная доставка рабочего коммита, а не приёмка Actions → GHCR → VDS. До merge и успешного CI main
оставлен root-файл `/etc/messenger-dev/deploy-paused`, чтобы старый main не заменил вручную установленную версию.
После merge администратор переустанавливает доверенную команду из проверенного main по инструкции установки,
затем снимает паузу по инструкции отката выше и проверяет настоящую цепочку доставки.
Согласованное полное отключение VDS, письма об отказе/восстановлении, группировка и поиск ошибки коллегой
пока не выполнены. Наблюдение retention начато `2026-12-11T00:18:46Z`;
проверка фактического удаления возможна после 18 декабря с учётом асинхронного Compactor.

Проверено агентом 2026-12-10 до установки на VDS:

- API: lint/build — exit 0; `Test Files 31 passed`, `Tests 247 passed`; e2e — `15 passed`, `259 passed`.
- Web: verify и build — exit 0; `Test Files 53 passed`, `Tests 283 passed`. OpenAPI и Orval пересозданы.
- Деплой: `Ran 15 tests ... OK`; все 7 Docker-сценариев KAN-49 — `PASS` с новым стеком.
- Docker smoke: HTTPS/вход Grafana, поиск настоящего лога через Alloy/Loki, сбои и восстановление PostgreSQL/Redis,
  сохранение логов после down/up — `PASS`; временные проекты и их volumes удалены.
- Loki `-verify-config`, Alloy `validate`, Bash syntax и `git diff --check` — exit 0.
- Первые прогоны API test и web verify в sandbox упали на запрете локального SMTP (`EPERM`) и файловых
  наблюдателей (`EMFILE`); повторы вне sandbox прошли без изменений кода.

Пользователь подтвердил получение тестового email и сохранение группировки в Grafana Cloud.
На этапе 2026-12-10 не были проверены установка KAN-50 на VDS, успешный Cloud check нового `/api/ready`,
уведомления о настоящем сбое и восстановлении, полное отключение VDS, поиск ошибки коллегой
и фактическое удаление данных после 7 дней.
