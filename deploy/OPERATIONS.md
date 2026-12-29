# Эксплуатация dev-стенда

Для администратора VDS. Подключение команды и поиск ошибок описаны в [README](./README.md).
Действия на сервере выполняются через `ssh slack-dev` пользователем `admin` с sudo;
команды сборки и проверок — из корня локального репозитория.

## Файлы и доступ

| Путь на VDS | Назначение |
| --- | --- |
| `/opt/messenger-dev/stack` | Текущая конфигурация; ссылка на `releases/<SHA>` |
| `/etc/messenger-dev/stack.env` | Окружение Compose, включая пароль БД; root, `600` |
| `/etc/messenger-dev/deploy.json` | HTTPS `healthUrl` для деплоя; root, `600` |
| `/etc/messenger-dev/deploy-paused` | Запрет автоматического деплоя |
| `/var/lib/messenger-dev/` | `current.json`, `attempt.json`, watermark и история успешных версий |
| `/usr/local/lib/messenger-dev/deploy.mts` | Доверенная команда; обновляется администратором из проверенного main |

Секреты находятся вне Git и образов. Каталог `/etc/messenger-dev` — root, `700`;
`deploy.json` не может быть symlink. Дополнительные секреты API — в `api.env` из
[шаблона окружения](./dev/.env.example). Для входа через GitHub положите в `api.env` `GITHUB_CLIENT_ID` и
`GITHUB_CLIENT_SECRET` (и при необходимости `GITHUB_OAUTH_CALLBACK_URL=https://95.182.102.76/api/auth/github/callback`),
проверьте callback URL в GitHub App и право `Email addresses: Read-only`.
Для GitHub-интеграции (KAN-139, ADR-0027) добавьте туда же `GITHUB_APP_ID`, `GITHUB_APP_SLUG`,
`GITHUB_APP_PRIVATE_KEY` (PEM в base64 одной строкой), `GITHUB_TOKEN_ENCRYPTION_KEY` (`openssl rand -base64 32`),
`GITHUB_WEBHOOK_SECRET` и при необходимости
`GITHUB_LINK_CALLBACK_URL=https://95.182.102.76/api/auth/github/link/callback`. Настройки GitHub App, права,
события и webhook URL — в [ADR-0027](../docs/adr/0027-github-integration.md#github-app-и-секреты). Без полного набора
настройки интеграции отвечают `configured: false`, а вход через GitHub продолжает работать.
Не печатайте `docker compose config` без `--quiet`: там пароль БД и секреты API.
Автодеплой скрывает вывод Docker Compose и передаёт в Actions только название команды при ошибке.
При ошибке `Docker Compose config failed` проверьте `stack.env` и `api.env` в закрытом терминале на VDS:
даже с `--quiet` Compose может вывести часть некорректной строки при разборе env-файла.
Переменные терминала имеют приоритет над env-файлом.

Публичные порты — SSH, HTTP и HTTPS (22/80/443). API, БД, Redis и мониторинг не публикуют свои порты.
`deploy` не входит в группы Docker/sudo и может вызвать только
`sudo -n /usr/local/sbin/messenger-dev-deploy` без аргументов. Ключ CI отдельный, с `restrict`;
проверка host keys обязательна, административный ключ в Actions не используется.

### Проверка входа через GitHub

Для локального фронтенда с общим API проверьте `CORS_ORIGIN=http://localhost:3000` в `stack.env`
и параметры входа в `api.env`. Для локального API эти настройки читаются из корневого `.env`.
В GitHub App зарегистрируйте адрес возврата для каждого используемого режима.

| Как браузер обращается к API | Адрес возврата после входа |
| --- | --- |
| Через Next.js на компьютере разработчика, с общим или локальным API | `http://localhost:3000/api/auth/github/callback` |
| Напрямую к локальному API с `NEXT_PUBLIC_API_URL=http://localhost:3001` | `http://localhost:3001/api/auth/github/callback` |

Когда хост из `X-Forwarded-Host` или `Host` совпадает с хостом `CORS_ORIGIN`, API строит адрес возврата
на основе `CORS_ORIGIN`. В браузере проверьте, что `GET /api/auth/github` перенаправляет на GitHub
с ожидаемым `redirect_uri` и устанавливает cookie `github_oauth_state` на localhost.
После возврата `GET /api/auth/me` через тот же адрес API должен вернуть 200.
Cookie на localhost общие для портов 3000 и 3001. При параллельных попытках входа одна перезапишет
`state` другой.

Для Netlify проверьте `NEXT_PUBLIC_API_URL` сборки и маршрутизацию `/api/*` в панели Netlify.
При проксировании на том же домене укажите адрес фронтенда в `CORS_ORIGIN` и зарегистрируйте
`{адрес фронтенда}/api/auth/github/callback` в GitHub App. Для deploy preview проверьте фактический
домен конкретной сборки и её адрес возврата отдельно. После изменения настроек пересоберите фронтенд
или перезапустите API в зависимости от того, где изменились переменные. Проверьте `Set-Cookie` и `/api/auth/me`.

## Первый запуск на подготовленном VDS

Текущий хост: `95.182.102.76`, Ubuntu, `linux/amd64`, 2 CPU / 4 ГБ RAM / 40 ГБ диска.
Нужны Docker/Compose с поддержкой `up --wait --wait-timeout`, Git, `flock`, curl, OpenSSL,
Certbot и **Node.js 24 LTS ≥ 24.12 по `/usr/bin/node` на хосте**. Node.js в API-образе его не заменяет.

### Сертификат

На новом хосте сначала настройте HTTP-сервер для ACME webroot `/var/lib/messenger-dev/acme`.
Затем выпустите сертификат (email владельца вводится в терминале):

```sh
sudo certbot certonly --webroot -w /var/lib/messenger-dev/acme \
  --ip-address 95.182.102.76 --preferred-profile shortlived --cert-name slack-dev-ip
```

Compose монтирует весь `/etc/letsencrypt`, чтобы ссылки `live/` → `archive/` работали:
`TLS_CERTS_DIR=/etc/letsencrypt`, `TLS_CERT_PATH=live/slack-dev-ip`.

### Первая доставка образа без registry

На локальном компьютере из чистого checkout (Bash; платформа указана и для ARM-компьютера):

```bash
set -euo pipefail
git status --short
revision=$(git rev-parse HEAD)
image="messenger-api:$revision"
archive="/tmp/messenger-api-$revision.tar.gz"
docker buildx build --platform linux/amd64 --load -f apps/api/Dockerfile \
  --label "org.opencontainers.image.revision=$revision" -t "$image" .
docker image save "$image" | gzip > "$archive"
shasum -a 256 "$archive"
scp "$archive" slack-dev:
ssh slack-dev "sha256sum messenger-api-$revision.tar.gz"
```

Сравните SHA-256. При совпадении загрузите образ на VDS:

```bash
ssh -t slack-dev "sudo docker image load -i messenger-api-$revision.tar.gz"
ssh -t slack-dev "sudo docker image inspect '$image' --format '{{.Os}}/{{.Architecture}} user={{.Config.User}}'"
```

Ожидается `linux/amd64 user=node`. Доставьте также `deploy/dev/` и `apps/api/migrations/`
из того же коммита с сохранением относительных путей, без локальных env-файлов.

### Bootstrap и секреты

Из доставленного checkout на VDS (замените `COMMIT_SHA` полным SHA загруженного образа):

```sh
sudo bash deploy/dev/bootstrap.sh messenger-api:COMMIT_SHA /home/admin/slack-dev-deploy.pub
```

[Bootstrap](./dev/bootstrap.sh) создаёт окружение с паролем PostgreSQL, секрет Grafana и htpasswd Mailpit,
применяет миграции, собирает дашборды Grafana, запускает стек и проверяет API/почту/Socket.IO.
Публичный ключ deploy — необязательный второй аргумент; готовый htpasswd — необязательный третий.
Без готового htpasswd логин Mailpit — `dev`, пароль хранится в `/etc/messenger-dev/mail-access`.
Пароль Grafana — в `/etc/messenger-dev/grafana-admin-password`, логин — `admin`.
Пароли читать только через sudo в терминале и передавать вне Git/чата.

При повторном bootstrap секреты сохраняются; `API_IMAGE` в существующем `stack.env` обновляйте явно.
Для конфигурации с мониторингом на существующем VDS заранее выполните
`sudo bash deploy/dev/prepare-monitoring.sh`: файл пароля Grafana должен принадлежать `472:472`, права `400`.
Изменение этого файла после первого входа не меняет пароль в БД Grafana.
Для команды создаются отдельные учётные записи Viewer; anonymous и самостоятельная регистрация выключены.
Автодеплой загруженные setup-скрипты не исполняет.

## Настройка автоматической доставки

1. Из проверенного checkout main доставьте `deploy.mts`, `deploy.example.json` и `install-deploy.sh`.
   При первой установке подготовьте конфигурацию; на действующем VDS сохраните существующий файл:

   ```sh
   sudo install -d -o root -g root -m 700 /etc/messenger-dev
   sudo install -o root -g root -m 600 deploy/dev/deploy.example.json /etc/messenger-dev/deploy.json
   sudoedit /etc/messenger-dev/deploy.json
   ```

   Укажите в JSON `"healthUrl": "https://95.182.102.76/api/ready"`, затем выполните
   `sudo bash deploy/dev/install-deploy.sh`. Установщик проверяет конфигурацию, Node.js и sudoers.
   На существующем VDS замените `/api/health` на `/api/ready` через `sudoedit` до переустановки:
   команда отклоняет URL без проверки зависимостей.
2. На VDS выполните `sudo -H docker login ghcr.io -u GHCR_USERNAME` (подставьте владельца токена) и введите отдельный PAT classic
   с `read:packages` и доступом к приватному пакету организации. Учётные данные root:
   `/root/.docker` — `700`, `config.json` — `600`; Docker хранит токен без шифрования.
3. В GitHub Actions задайте Secrets `DEV_SSH_KEY` и `DEV_SSH_KNOWN_HOSTS` (заранее проверенные ключи хоста),
   Repository variable `DEV_SSH_HOST=95.182.102.76`. SSH-пользователь `deploy` и удалённая команда фиксированы.
4. Пакет `ghcr.io/project-messenger/monorepo-app-api` должен быть **Private**, связан с репозиторием,
   Actions должен иметь право публикации. Публикация использует `GITHUB_TOKEN`.

[Workflow](../.github/workflows/deploy-dev.yml) запускается после успешного push-CI main
и вручную с main. PR не запускает деплой. Выбирается последний успешный push-CI
по `run_number`; образ получает SHA-тег и фиксируется по digest с проверкой revision label.
Существующие SHA-теги не пересобираются; не удаляйте нужные для отката образы.

Порядок доставки: `flock` → проверка SHA/образа/файлов → PostgreSQL/Redis → миграции → сборка дашбордов → Compose →
`nginx -t`/reload → внешний HTTPS `/api/ready` и совпадение образа API. Watermark запрещает старые версии даже после
ошибки миграции. Неудачный health не запускает автоматический откат. Только транспортные ошибки SSH
(код 255) повторяются до пяти раз; отказ удалённой команды или записи локального результата завершает workflow
без немедленного повтора миграции.
После сбоя SSH доставку опубликованного образа восстанавливает [таймер на VDS](#резервная-сверка-на-vds).
Если публикация образа не удалась, повторите запуск workflow вручную с main.
Если SHA и digest совпадают с последним успешным деплоем, команда проверяет состояние всех постоянных
сервисов Compose, внешний readiness и фактический образ API.
При успехе миграции, сборка дашбордов, Compose up и reload Nginx пропускаются (`UNCHANGED_SHA`);
при отказе выполняется обычное применение для восстановления стенда.
Мигратор ограничивает ожидание блокировки SQL десятью секундами, каждый SQL-запрос — 120 секундами
(серверные `lock_timeout` и `statement_timeout`, только для его соединений). Отказ завершает контейнер
с ошибкой, новая версия API не запускается; после устранения причины повторите доставку.
Долгую миграцию сначала проверьте отдельно и согласуйте изменение лимита; таймаут не откатывает
уже применённые предыдущими деплоями миграции.

### Резервная сверка на VDS

Таймер systemd запускает ту же доверенную команду примерно через две минуты после загрузки VDS и
каждые 15 минут. Для этого нужны исходящие подключения к GitHub и GHCR. Если образ для зелёного CI
ещё публикуется, следующая сверка повторит попытку. Если другой деплой или откат уже держит
`deploy.lock`, таймер сразу пропускает сверку. В этом случае `flock` возвращает код 75, который
systemd считает штатным. Если блокировка свободна, сервис запускает `deploy.mts --locked deploy`
под ней. Запуски через SSH и откат ждут освобождения блокировки.
`/etc/messenger-dev/deploy-paused` приостанавливает оба способа доставки.

Обновите доверенную команду из проверенного `main`, затем доставьте оба файла из
[`deploy/dev/systemd/`](./dev/systemd/) на VDS. Из каталога с этими файлами выполните:

```sh
sudo systemd-analyze verify ./messenger-dev-deploy.service ./messenger-dev-deploy.timer
sudo install -o root -g root -m 644 messenger-dev-deploy.service messenger-dev-deploy.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now messenger-dev-deploy.timer
systemctl list-timers messenger-dev-deploy.timer
```

Если VDS уже загрузился больше двух минут назад, первая сверка может начаться сразу после включения.
После запуска от таймера проверьте, что при актуальном здоровом релизе выведен `UNCHANGED_SHA`,
а при доставке новой версии `current.json` содержит ожидаемый SHA и `/api/ready` отвечает успешно:

```sh
sudo journalctl -u messenger-dev-deploy.service -n 50 --no-pager
sudo cat /var/lib/messenger-dev/current.json
curl --fail https://95.182.102.76/api/ready
```

Только таймер на VDS выполняет плановые сверки.
Для остановки будущих сверок на VDS выполните `sudo systemctl disable --now messenger-dev-deploy.timer`.

### Лимит GitHub API на VDS

Команда на VDS запускается через `env -i` и выбирает успешный CI без `GH_TOKEN`; токен Actions
ей не передаётся. Токен входа в GHCR используется Docker отдельно. Анонимный GitHub REST API имеет
[лимит 60 запросов в час на исходящий IP](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#primary-rate-limit-for-unauthenticated-users).
Один выбор версии читает от одной до десяти страниц. При интервале 15 минут таймер расходует
4–40 запросов в час. Учитывайте также запуски после CI, ручные запуски и другие обращения с того же IP.

При исчерпании лимита выбор версии и workflow завершаются ошибкой до обновления контейнеров;
следующая плановая сверка попробует снова. Для диагностики выполните **на VDS**:

```sh
curl --silent --show-error --dump-header - --output /dev/null \
  'https://api.github.com/repos/project-messenger/monorepo-app/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=1'
```

Проверьте HTTP-код и `x-ratelimit-remaining` / `x-ratelimit-reset` (время восстановления лимита в Unix seconds).
При нулевом остатке дождитесь reset; частые ручные повторы только расходуют лимит. Отдельный read-only API-токен
в текущую схему не добавлен; его подключение через защищённый файл потребует изменения доверенной команды,
а простой `export GH_TOKEN` не переживёт очистку окружения.

### Первое включение после merge KAN-46

До merge и успешного CI main **сохранить паузу**. После них:

1. Переустановить доверенную команду из проверенного main через `install-deploy.sh`.
2. Убедиться, что подготовлены секреты и конфигурация с `/api/ready`, и сохранить
   [комплект восстановления ручной версии](#восстановление-первой-ручной-версии).
   Только после успешного сохранения административно снять паузу:

   ```sh
   sudo rm /etc/messenger-dev/deploy-paused
   ```

3. Запустить workflow `Deploy shared dev` с main и проверить настоящую цепочку Actions → GHCR → VDS.
   Ручной вызов команды на VDS сам по себе не подтверждает доставку из Actions.

## Диагностика

На VDS:

```sh
sudo cat /var/lib/messenger-dev/current.json
sudo cat /var/lib/messenger-dev/attempt.json
sudo cat /var/lib/messenger-dev/watermark
sudo docker compose --env-file /etc/messenger-dev/stack.env -f /opt/messenger-dev/stack/deploy/dev/compose.yml ps -a
sudo docker compose --env-file /etc/messenger-dev/stack.env -f /opt/messenger-dev/stack/deploy/dev/compose.yml logs --tail 100 api nginx
```

`curl --fail https://95.182.102.76/api/ready` проверяет внешний HTTPS и зависимости API.
Healthcheck Nginx проверяет только внутренний HTTP endpoint; `healthy` не доказывает доступность HTTPS.

`current.json` — последний подтверждённый деплой; `attempt.json` — последняя попытка, включая отказ подготовки
до получения digest. После неудачного обновления контейнеры уже могут использовать новую версию —
сверяйте `docker inspect`. До первого автоматического деплоя файлов может не быть.
Одна внешняя команда ограничена 10 минутами; после обрыва Docker-клиента `messenger-dev-migrate`
может продолжить работу. Проверьте его завершение перед повтором, не удаляйте работающий migrator.

При 503 от `/api/ready` проверьте PostgreSQL/Redis и логи в Grafana. При недоступности всего VDS
смотрите Grafana Cloud и консоль хостинга. После восстановления: `uptime`, `free -h`, `df -h`,
`sudo journalctl -k -b`, `sudo journalctl -u docker --since '30 minutes ago'`.
Журнал ОС Alloy не собирает. При проблемах доставки проверьте доступ/срок PAT, Secrets, host keys и сеть;
повторы не исправляют ошибку миграции или неверные секреты.

### Административный откат

Выберите ранее успешно развёрнутый SHA из `/var/lib/messenger-dev/<SHA>.json` и проверьте совместимость
старого API с уже применённой схемой. Версии после KAN-106 (каналы проектов и системные сообщения)
нельзя откатывать только образом API на БД с уже применённой миграцией: прежний API не отдаёт `kind`
даже для обычных сообщений, чего ожидают новые клиенты со строгой проверкой, а записанное системное
сообщение он возвращает с `userId: null`, что нарушает его прежний контракт. Если миграция KAN-106
создала строки `conversation_members` для участников проектов, прежние правила доступа к каналам
проекта определяют доступ по этим строкам, а не по `project_members`. Пауза автодеплоя не запрещает
изменять состав проектов, а старый API при исключении после переключения удаляет `project_members`,
оставляя `conversation_members`, поэтому защита должна действовать на весь период отката, включая
изменения состава после переключения на старый API. До возврата совместимой версии выберите по
согласованию с командой и опишите в плане одно из двух: закрыть старому API доступ к данным каналов
проекта — и к HTTP-запросам, и к доставке через сокеты (`message:new`, отправка `message:send`),
отключая сокеты пользователей или выводя их из комнат каналов; либо при каждом изменении состава
проекта (исключении из проекта/workspace, выходе) синхронно отзывать `conversation_members` этих
пользователей и в том же шаге выводить сокеты пользователя из комнат `chat:<id>` (или разрывать
его соединения), не дожидаясь возврата совместимой версии. Одного удаления строк недостаточно: уже
открытый сокет остаётся в комнате и продолжает получать новые сообщения канала. Перед таким
откатом нужен согласованный план по клиентам, данным и доступу; схема БД и
системные сообщения автоматически не откатываются.

Для KAN-107 (группы) действует то же ограничение: прежний API не знает маршрутов групп и не признаёт
`kind = 'group'` в чтении, отправке и комнатах, а его `MembersService` при исключении или выходе из
пространства не удаляет строки участников групп и не передаёт владение. После возврата совместимой версии
или повторного приглашения в пространство прежнее участие в группах и владение восстановятся, если строки не
поправлены. На время отката до KAN-107 запретите изменения состава пространства либо синхронно отзывайте
участников групп и передавайте владение; план согласуйте с командой.

Для KAN-108 («Избранное») действует то же ограничение. Прежний API не знает маршрута
`GET /api/workspaces/:id/self-chat`, не признаёт `kind = 'self'` в общем чтении, отправке и комнатах и не
возвращает поле `savedFrom` даже для обычных сообщений, тогда как новые схемы `@app/shared` требуют его в
истории и успешных ответах WebSocket. Если новая версия уже записала «Избранное», прежний API не отдаст его и
его историю; строки и ссылки при этом сохраняются. Успешный `/api/ready` подтверждает только работоспособность
процесса и доступность БД/Redis, а не восстановление пользовательских операций. Согласование версий клиентов
возвращает обычный обмен сообщениями, но не доступ к сохранённому «Избранному»: для него нужен совместимый API.
На время отката не открывайте «Избранное» либо верните совместимую версию до работы с ним; план согласуйте так
же, как для KAN-106/107. Также прежний API не оборачивает удаление пространства и проекта, выход из
группы (включая выход последнего участника, удаляющий группу), удаление или выход участника
пространства (когда опустевшие группы удаляются) и удаление участника группы в `withDeadlockRetry()`:
если до отката записаны взаимные копии сообщений между двумя пространствами, одновременные удаления
этих пространств могут столкнуться с `40P01` даже при согласованных версиях клиентов и закрытом
«Избранном», и первое удаление вернёт ошибку. То же возможно, когда сообщение канала проекта сохранено
в «Избранное» другого пространства: каскад удаления проекта очищает ссылку и через триггер блокирует
переписку копии, а одновременное удаление принимающего пространства блокирует ту же переписку и
удаляет её сообщения; это происходит и при одном удалении пространства за раз, если параллельно
удаляется проект. Ещё один такой источник — удаление группы выходом последнего участника или при
удалении/выходе участника пространства: каскад группы очищает ссылки на её сообщения в «Избранном»
другого пространства и блокирует переписку копии, пока принимающее пространство удаляет ту же
переписку. На время отката выполняйте удаления пространств, проектов и групп, включая выход последнего
участника группы и операции с составом пространства, удаляющие группы, последовательно либо верните
совместимый API с повторами.

Выполните, заменив `COMMIT_SHA`:

```sh
sudo env -i PATH=/usr/bin:/bin HOME=/root /usr/bin/node /usr/local/lib/messenger-dev/deploy.mts rollback COMMIT_SHA
```

Команда ставит автодеплой на паузу и возвращает сохранённые конфигурацию и digest.
Миграции назад не применяются, volumes не удаляются. После исправления вернуть актуальную версию можно так:

```sh
sudo rm /etc/messenger-dev/deploy-paused
sudo /usr/local/sbin/messenger-dev-deploy
```

### Восстановление первой ручной версии

До первого автодеплоя `rollback SHA` недоступен: у ручной установки `a70c8d0` нет `<SHA>.json`.
`stack-kan48` появляется только после успешного применения и активации, поэтому при отказе финальной
проверки первого обновления его может ещё не быть. До снятия паузы сохраните конфигурацию,
окружение и **фактический** образ работающего API. На VDS под `admin`:

```sh
sudo env -i PATH=/usr/bin:/bin HOME=/root flock --exclusive --close /var/lib/messenger-dev/deploy.lock bash <<'SH'
set -euo pipefail
test -f /etc/messenger-dev/deploy-paused
test ! -e /var/lib/messenger-dev/current.json
backup=/var/lib/messenger-dev/manual-recovery
test ! -e "$backup"
install -d -m 700 "$backup"
cp -aL /opt/messenger-dev/stack "$backup/stack"
container=$(docker compose --env-file /etc/messenger-dev/stack.env -f /opt/messenger-dev/stack/deploy/dev/compose.yml ps -q api)
image=$(docker inspect --format '{{.Image}}' "$container")
printf '%s\n' "$image" > "$backup/image.id"
sed '/^API_IMAGE=/d' /etc/messenger-dev/stack.env > "$backup/stack.env"
printf 'API_IMAGE=%s\n' "$image" >> "$backup/stack.env"
chmod 600 "$backup/stack.env"
docker image save -o "$backup/api-image.tar" "$image"
docker compose --env-file "$backup/stack.env" -f "$backup/stack/deploy/dev/compose.yml" config --quiet
curl --fail --silent --show-error --max-time 15 https://95.182.102.76/api/ready
touch "$backup/complete"
SH
```

Снимок готов только при наличии `manual-recovery/complete`. При ошибке сохранения не снимайте паузу;
устраните причину и перенесите неполный каталог в сторону перед повтором. В снимке есть секреты:
оставьте каталог root-only. Это комплект возврата приложения, **не резервная копия БД**.
До первого включения проверьте совместимость ручного API с миграциями первого main; если они несовместимы,
нужен отдельный план восстановления БД, включать автодеплой по этой инструкции нельзя.

Если первый автодеплой заменил контейнеры, но завершился ошибкой, поставьте паузу и верните снимок:

```sh
sudo touch /etc/messenger-dev/deploy-paused
sudo env -i PATH=/usr/bin:/bin HOME=/root flock --exclusive --close /var/lib/messenger-dev/deploy.lock bash <<'SH'
set -euo pipefail
test ! -e /var/lib/messenger-dev/current.json
backup=/var/lib/messenger-dev/manual-recovery
test -f "$backup/complete"
docker image load -i "$backup/api-image.tar"
docker compose --env-file "$backup/stack.env" -f "$backup/stack/deploy/dev/compose.yml" up -d --wait --wait-timeout 180
docker compose --env-file "$backup/stack.env" -f "$backup/stack/deploy/dev/compose.yml" up -d --no-deps --force-recreate --wait --wait-timeout 180 nginx
curl --fail --silent --show-error --max-time 15 https://95.182.102.76/api/ready
cp -p "$backup/stack.env" /etc/messenger-dev/stack.env.next
ln -s "$backup/stack" /opt/messenger-dev/stack.next
if test -d /opt/messenger-dev/stack && ! test -L /opt/messenger-dev/stack; then
  mv /opt/messenger-dev/stack /opt/messenger-dev/stack-kan48
fi
node -e 'require("node:fs").renameSync(process.argv[1], process.argv[2])' /opt/messenger-dev/stack.next /opt/messenger-dev/stack
mv /etc/messenger-dev/stack.env.next /etc/messenger-dev/stack.env
SH
```

Мигратор и откат схемы здесь не запускаются, volumes сохраняются, пауза остаётся. Перед восстановлением
убедитесь, что `messenger-dev-migrate` уже завершился, как описано в диагностике.
Проверьте `/api/ready`, фактический ID API против `manual-recovery/image.id` и сохранность тестовых данных.
`attempt.json` и watermark сохраняют сведения о неудачной новой версии; метаданные успешного автодеплоя
для ручной версии не создаются. Если `current.json` уже есть, используйте обычный административный откат.

### Данные и сертификаты

Обычный `down` и пересоздание контейнеров сохраняют volumes. **Не применяйте `down --volumes` на VDS.**
Смена пароля в `stack.env` не меняет пароль уже созданной БД. Резервные копии — отдельная задача;
контролируйте место через `df -h` и `docker system df`, не очищайте volumes для освобождения места.
Releases/образы автоматически не удаляются. `unhealthy` сам по себе не перезапускает контейнер.

Продление сертификата обслуживает `snap.certbot.renew.timer`;
[hook](./dev/renew-nginx.sh) проверяет и перезагружает текущий Nginx:

```sh
sudo certbot renew --cert-name slack-dev-ip --dry-run --run-deploy-hooks
systemctl list-timers snap.certbot.renew.timer
```

## Метрики инфраструктуры (KAN-161)

[ADR-0032](../docs/adr/0032-shared-dev-metrics.md). Следующие шаги предназначены для согласованного окна
на VDS. До merge приостановите автоматическую доставку через `/etc/messenger-dev/deploy-paused`, дождитесь
окончания текущего деплоя. Зафиксируйте SHA и digest для отката, сохраните резервные копии БД и данных
Grafana (включая OAuth и ручные дашборды). Проверьте `free -h`, `df -h /`, `docker stats --no-stream`,
`docker info --format '{{.Driver}} {{.DockerRootDir}}'`. Ожидается корень Docker `/var/lib/docker`.
Новые контейнеры ограничены суммарно 896 МиБ RAM. Prometheus опрашивает API каждые 15 с, остальные цели каждые 30 с,
удаляет старые блоки по достижении 7 дней или 1 ГБ. Для WAL, активного блока и уплотнения нужен запас.

Только на VDS применяется [host.yml](./dev/monitoring/host.yml). Node Exporter видит файловую систему
хоста только для чтения. cAdvisor получает доступ к cgroups, данным Docker и Docker socket.
Как и Alloy, это доверенный компонент с фактическими правами администратора. Для драйвера
`overlayfs` с containerd snapshotter [cAdvisor требует доступ к containerd](https://github.com/google/cadvisor/blob/v0.62.0/container/docker/factory.go#L331-L336).
Только после проверки пути и согласования этого доступа укажите
`CADVISOR_CONTAINERD_SOCKET=/run/containerd/containerd.sock` в stack.env. При overlay2 оставьте переменную
незаданной. Не открывайте эти сокеты по сети. Тестовые стеки подставляют test-host.yml без этих монтирований.
Smoke-тест добавляет к метрикам cAdvisor тестовые метки проекта и сервиса и проверяет, что после
фильтрации в Prometheus есть данные CPU и памяти. Получение меток от Docker проверяется на VDS.
Фильтр Prometheus и сборщик хоста рассчитаны на имя проекта `messenger-dev` из compose.yml.

На существующем стенде выполните из проверенной версии репозитория от root при работающем старом стеке:

```bash
set -euo pipefail
test -f /etc/messenger-dev/deploy-paused
pg=$(docker compose --env-file /etc/messenger-dev/stack.env -f /opt/messenger-dev/stack/deploy/dev/compose.yml ps -q postgres)
bash deploy/dev/monitoring/prepare-postgres.sh "$pg"
```

Скрипт создаёт pg_stat_statements в БД приложения и роль messenger_metrics с pg_monitor.
Пароль хранится в /etc/messenger-dev/metrics-password (65534:65534, 400), при повторном запуске
используется тот же файл. При первом запуске нового стенда это делает bootstrap.sh.
Параметр shared_preload_libraries применяется при первом обновлении Compose с перезапуском PostgreSQL.
Если уже настроены другие библиотеки, сначала согласуйте их сохранение.

На обоих типах стенда установите сборщик от root из проверенной версии. Автодеплой эти файлы не устанавливает.

```bash
install -d -m 755 /var/lib/messenger-dev/textfile /usr/local/lib/messenger-dev
install -m 755 deploy/dev/monitoring/collect-host.sh /usr/local/lib/messenger-dev/
install -m 644 deploy/dev/systemd/messenger-metrics.{service,timer} /etc/systemd/system/
systemd-analyze verify /etc/systemd/system/messenger-metrics.{service,timer}
systemctl daemon-reload
systemctl enable --now messenger-metrics.timer
systemctl start messenger-metrics.service
```

После подготовки снимите паузу в согласованное окно и проверьте штатную доставку, /api/ready, OAuth,
старые панели и логи. В Grafana → Explore → Prometheus проверьте шесть целей up=1,
pg_up=redis_up=1 и pg_exporter_last_scrape_error=0, метрики CPU, диска, сети и памяти по сервисам.
Проверьте `node_filesystem_avail_bytes{mountpoint="/"}`, `node_memory_SwapFree_bytes`,
`container_fs_reads_bytes_total`, `container_network_receive_bytes_total`, `pg_stat_activity_count`,
`redis_connected_clients`. Отсутствие серий не означает нулевую нагрузку. Таймер каждые 30 с атомарно
записывает состояние контейнеров и трафик интерфейсов хоста. Если
`time() - messenger_host_snapshot_timestamp_seconds` превышает 90 с, проверьте
`journalctl -u messenger-metrics.service`. Сравните расход ресурсов до и после обновления.

При откате на версию до KAN-161 приостановите доставку, отключите `systemctl disable --now messenger-metrics.timer`
и остановите пять новых сервисов через Compose новой версии перед штатным откатом. Старый Compose не управляет
ими. Сохраните все volumes, пароль и роль. Возврат старой команды PostgreSQL тоже перезапустит БД.

### Запросы для проверки метрик в Grafana

| Что проверить | PromQL |
| --- | --- |
| Отвечают ли экспортёры | `up` |
| Доступность самих БД | `pg_up`, `redis_up` |
| Свободная память VDS | `node_memory_MemAvailable_bytes` |
| Память контейнеров | `sum by (service) (container_memory_working_set_bytes{service!=""})` |
| Состояние и перезапуски | `messenger_container_state`, `messenger_container_restarts_total` |
| Длинные транзакции и блокировки | `pg_long_running_transactions`, `pg_locks_count` |
| Самые медленные запросы в среднем за час | `topk(10, increase(pg_stat_statements_seconds_total[1h]) / (increase(pg_stat_statements_calls_total[1h]) > 0))` |
| Память, операции и вытеснения Redis | `redis_memory_used_bytes`, `rate(redis_commands_processed_total[5m])`, `increase(redis_evicted_keys_total[1h])` |

При пересоздании контейнера его счётчик начинается заново с новым идентификатором.
Статистика SQL агрегирована по ID. В Grafana нет текста запроса и значений параметров.

### Метрики приложения

В [Compose](./dev/compose.yml) API подключён к внутренней сети `monitoring`.
Prometheus опрашивает `http://api:9091/metrics` (переменная `METRICS_PORT`). При смене порта
обновите также [цель api](./dev/monitoring/prometheus.yml). Не публикуйте порт на хосте.
В Grafana → Explore → Prometheus проверьте `up{job="api"} == 1`, затем
`http_requests_total{route="/api/health"}` и `websocket_connections_active`.
После отправки сообщения появятся серии `websocket_events_total{event="message:send"}`.
Счётчики сбрасываются при перезапуске процесса. Для частоты используйте `rate`, например
`sum by (method, route) (rate(http_requests_total{status_class="5xx"}[5m]))`.

В access log Nginx первое поле — сгенерированный `$request_id`. Во всех location API
перезаписывайте входящий `X-Request-ID`, поскольку API доверяет прокси. Сравните идентификатор
в заголовках ответа и JSON-логах API. В Loki ищите его по тексту среди сервисов `nginx` и `api`.
Не добавляйте `requestId` в индексируемые метки.

### Дашборды и предупреждения Grafana

Перед первой доставкой сохраните резервную копию `grafana_data` с БД Grafana при остановленной записи.
Проверьте, что UID из [дашбордов](./dev/dashboards.mts) и [правил](./dev/monitoring/alerting/rules.yml)
не заняты ручными объектами. В Alerting → Contact points проверьте наличие встроенного получателя
`empty` без интеграций (в API `/grafana/api/alertmanager/grafana/config/api/v1/alerts` это
`{"name":"empty"}` в `alertmanager_config.receivers`). При несовпадении приостановите обновление.
Grafana проверяет получателя при запуске. Все шесть правил используют его напрямую, общая политика
не меняется. SMTP и Mailpit для мониторинга не нужны.

После успешных миграций контейнер `migrate` собирает пять JSON из [описаний панелей](./dev/dashboards.mts)
в том `grafana_dashboards`. При откате дашборды собираются из выбранной версии. Grafana читает этот том
в режиме только для чтения. [Провайдер](./dev/monitoring/dashboards.yml) проверяет файлы каждые 30 секунд
и загружает их в папку **Messenger · Dev**. Ручные дашборды остаются в `grafana_data`.

Для локального просмотра JSON из корня репозитория выполните `node deploy/dev/dashboards.mts /tmp/messenger-dashboards`
с Node.js 24. Изменения вносите в TypeScript. Сгенерированные файлы в Git не добавляйте.

Правила загружаются при старте Grafana. После доставки проверьте старые ручные дашборды, вход
участника организации через GitHub и отказ постороннему. Сверьте пять новых UID, доступ Viewer
к панелям и журналу, переход по Request ID, привязки правил и отсутствие ошибок вычисления.

Группа `messenger-dev` проверяет условия раз в минуту. Начальные значения следует сверить с нагрузкой VDS.

| Условие | Сколько должно сохраняться |
| --- | --- |
| CPU в среднем за 5 минут выше 85% | 5 минут |
| Доступно менее 10% RAM | 5 минут |
| На разделе `/` доступно менее 15% | 5 минут |
| Опрос цели не удался, БД недоступна, контейнер остановлен или unhealthy, снимок старше 90 секунд либо данные пропали | 2 минуты |
| За 15 минут доля 5xx выше 10%, минимум 20 ответов и 3 ошибки | 2 минуты |
| За 15 минут p95 выше 1 секунды при 30 и более запросах | 5 минут |

При изменении состава стенда сверяйте шесть целей Prometheus и 13 постоянных сервисов Compose
(без `migrate`) с правилом доступности и [тестовыми данными](./dev/dashboard-smoke.mts).
Сбой опроса не обязательно означает отказ приложения. Сравните `up`, состояние контейнера и готовность API.
Для HTTP исключены `/api/health` и `/api/ready`. Обрывы не входят в долю 5xx, но входят в гистограмму.
Для предупреждения и линии «5xx · весь API» на графике доли ошибок API с запуска публикует два ряда `http_application_responses_total`
с результатами `5xx` и `other`. После первого опроса Prometheus учитывает первые ошибки даже на новом
маршруте. Запросы до первого опроса могут не попасть в расчёт. Фильтры метода и маршрута не меняют общую долю 5xx.
Для детализации по маршрутам Grafana использует
`http_requests_total`, где каждый ряд появляется при первом запросе с таким набором меток.
При отсутствии трафика правила HTTP остаются в норме. Прирост счётчиков приблизителен, особенно
после запуска и при редких запросах. Для конкретного запроса используйте Loki.

В **Alerting → Alert rules** откройте правило и его историю. Проверьте переходы Pending → Alerting → Normal
и ссылку на панель. Для воспроизведения отказов используйте изолированный стек. Локальный smoke
проверяет запросы, пороги через promtool и сохранность ручного дашборда после перезапуска.
Внешняя проверка готовности независима от этих правил.

Откат файлов сам по себе не удаляет объекты из БД. Провайдер использует `disableDeletion: true`.
При возврате на версию до KAN-163 проверьте оставшиеся правила и панели. Для полного возврата
к исходному состоянию восстановите согласованную резервную копию Grafana до запуска старой версии,
учитывая потерю последующих изменений в её БД. Повторно проверьте OAuth и ручные дашборды.

## Логи и внешние уведомления

Сервисы и версии — в [Compose](./dev/compose.yml), переменные — в [шаблоне](./dev/.env.example),
настройки — в [monitoring/](./dev/monitoring). Alloy собирает только свой Compose-проект,
метки — `service` и `environment="dev"`. Docker-логи: `local`, 10 МБ × 3.
Alloy — доверенный контейнер с Docker socket; bind mount `:ro` не ограничивает методы Docker API.
Логи приложений не передаются в Grafana Cloud.

Loki: хранение `168h` с Compactor, ограничение поиска `168h`; физическое удаление chunks асинхронно
(по умолчанию дополнительная задержка 2 часа). Семь дней не ограничивают объём диска.

В Grafana откройте **Explore → Loki**, выберите время сбоя и сервис:

```logql
{environment="dev", service="api"} |~ "(?i)error|exception|failed"
```

Для запросов через прокси используйте `service="nginx"`; другие имена совпадают с сервисами Compose.
`/api/ready` возвращает 503 при отказе PostgreSQL/Redis. `/api/health` проверяет только HTTP-процесс.

Для проверки коллегой запросите уникальный путь `/KAN50-probe-<дата-время>` и найдите 404:
`{service="nginx"} |= "KAN50-probe-<дата-время>"`. Не используйте в нём секреты.
В целевой конфигурации Nginx маскирует токены приглашений и исключает query string из access log.
Error log выключен для маршрутов приглашений и входа/подключения GitHub (OAuth callback с `code` и `state`);
другие error logs могут содержать исходный URI.
Проверки маскирования включены в [локальный smoke-тест](#локальные-проверки-перед-изменением-инфраструктуры).

[Grafana Cloud check](https://lavendermantel2130.grafana.net/a/grafana-synthetic-monitoring-app/checks/102922/dashboard):

| Параметр | Значение |
| --- | --- |
| Проверка | HTTP GET `https://95.182.102.76/api/ready`, TLS включён, строго 200 |
| Тело ответа | `"status"\s*:\s*"ok"` |
| Запуск | Две публичные точки, каждые 180 с, timeout 5 с |
| Порог отказа | Failed Checks: 3 из 6 за 10 минут |
| Уведомления | Email участнику Cloud-организации; resolved включены |
| Группировка | `environment`, `service`, без `probe`; wait 30 с, interval 5 мин, repeat 24 ч |

Notification policy: `namespace=synthetic_monitoring`, `environment=dev`; в старых tenants метка может
называться `label_environment` — сверяйте фактические labels. Получатель — почта регистрации владельца;
тестовое письмо получено. Cloud-проверка включена, обе регулярные пробы были успешны.
Проверяйте лимиты Cloud-плана; платные опции не включаются автоматически.
Полное отключение VDS проверяется только в согласованное окно с доступом к консоли хостинга для включения.
Отдельной внешней проверки WebSocket нет; HTTP readiness не доказывает его работоспособность.

## Приёмка стенда

Автодоставка из проверенного `main` включена. [Первый прогон](https://github.com/project-messenger/monorepo-app/actions/runs/48962750467)
подтвердил доставку через GHCR, применение миграций и доступность API по HTTPS.
24 декабря 2026 года после [доставки из Actions](https://github.com/project-messenger/monorepo-app/actions/runs/51550869069)
проверены [административный откат](#административный-откат) и [восстановление по таймеру](#резервная-сверка-на-vds).
Для определения текущей версии используйте [диагностику](#диагностика).

Для завершения приёмки мониторинга нужны подтверждения следующих проверок:

- Проверить доступ через GitHub для участника организации `project-messenger` с ролью Viewer
  и отказ в доступе для пользователя вне организации. Попросить коллегу найти тестовую ошибку в Grafana.
- В согласованное окно проверить, что при отключении VDS приходит одно сгруппированное письмо,
  а после включения приходит уведомление о восстановлении.
- Подтвердить физическое удаление старых логов с учётом задержки Compactor.
  Наблюдение начато `2026-12-11T00:18:46Z`. Ограничение периода поиска само по себе удаления не доказывает.

Протоколы на VDS:

- Ручная установка — `/home/admin/kan50-a70c8d0/acceptance.log` и `acceptance.json`,
  метаданные — `/var/lib/messenger-dev/manual-installation.json`.
- Автодоставка — `/home/admin/kan49-acceptance/`. Контрольные отпечатки данных хранятся в закрытом каталоге
  `/var/lib/messenger-dev/acceptance-43a44a2384c428dc5c058660ceeefb93935a8379/`.
  При сравнении учитывайте, что время активности сессии меняется при обращении к API.

Решения по стенду описаны в ADR [0021](../docs/adr/0021-shared-dev-access-and-mail.md),
[0022](../docs/adr/0022-shared-dev-deployment.md), [0023](../docs/adr/0023-shared-dev-monitoring.md),
[0024](../docs/adr/0024-shared-dev-environment.md) и [0032](../docs/adr/0032-shared-dev-metrics.md).

## Локальные проверки перед изменением инфраструктуры

Нужны Node.js 24 ≥ 24.12, pnpm, Docker, Bash, curl и OpenSSL. Соберите тестовый образ из корня:

```sh
docker build -f apps/api/Dockerfile -t messenger-api:kan47 .
```

На Linux выполните:

```sh
pnpm verify:deploy
```

`verify:deploy` проверяет типы, lint и unit-тесты; настоящая блокировка требует Linux с `flock`.
На macOS вместо `verify:deploy` выполните:

```sh
pnpm typecheck:deploy && pnpm lint:deploy
node --test deploy/dev/lifecycle-required.test.mts
docker run --rm --entrypoint node -v "$PWD:/workspace:ro" -w /workspace \
  messenger-api:kan47 --test deploy/dev/deploy.test.mts deploy/dev/reconcile.test.mts
```

Затем на обеих системах выполните Docker-сценарии:

```sh
bash deploy/dev/smoke-test.sh
# Requires a built API image and Docker; uses a separate temporary project.
KAN49_TEST_IMAGE=messenger-api:kan47 node deploy/dev/integration-test.mts
```

Smoke и integration используют временные проекты, тестовые секреты и сертификаты,
удаляют только свои volumes/образы. Они проверяют миграции, HTTP/WebSocket, мониторинг, сбои,
откат и сохранность данных; GitHub API и GHCR в integration заменены fixtures.
Unit-тесты запускаются в CI для каждого PR. Сборка образа и оба Docker-сценария — для PR,
затрагивающих API, shared, инфраструктуру (включая этот документ), workflow или входы сборки;
при каждом push в `main` полный цикл обязателен. Точный список путей и поведение фильтра —
в [правилах CI](../docs/workflow.md#текущее-состояние-автоматических-проверок). Результаты прогонов — в PR.
Реальная доставка Actions/GHCR, внешние письма об отказе/восстановлении, поиск ошибки коллегой
и физическое удаление старых логов требуют отдельной приёмки.
