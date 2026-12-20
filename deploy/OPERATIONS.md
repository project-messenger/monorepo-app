# Эксплуатация dev-стенда

Для администратора VDS. Подключение разработчиков и текущий статус — в [README](./README.md).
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
[шаблона окружения](./dev/.env.example). Не печатайте `docker compose config` без `--quiet`: там пароль БД.
Переменные терминала имеют приоритет над env-файлом.

Публичные порты — SSH, HTTP и HTTPS (22/80/443). API, БД, Redis и мониторинг не публикуют свои порты.
`deploy` не входит в группы Docker/sudo и может вызвать только
`sudo -n /usr/local/sbin/messenger-dev-deploy` без аргументов. Ключ CI отдельный, с `restrict`;
проверка host keys обязательна, административный ключ в Actions не используется.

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
применяет миграции, запускает стек и проверяет API/почту/Socket.IO.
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

[Workflow](../.github/workflows/deploy-dev.yml) запускается после успешного push-CI main,
раз в 15 минут и вручную с main. PR не запускает деплой. Выбирается последний успешный push-CI
по `run_number`; образ получает SHA-тег и фиксируется по digest с проверкой revision label.
Существующие SHA-теги не пересобираются; не удаляйте нужные для отката образы.

Порядок доставки: `flock` → проверка SHA/образа/файлов → PostgreSQL/Redis → миграции → Compose →
`nginx -t`/reload → внешний HTTPS `/api/ready` и совпадение образа API. Watermark запрещает старые версии даже после
ошибки миграции. Неудачный health не запускает автоматический откат. Только транспортные ошибки SSH
(код 255) повторяются до пяти раз; отказ удалённой команды или записи локального результата завершает workflow
без немедленного повтора миграции.
После недоступности VDS доставку восстанавливает очередная сверка. Расписание Actions может задерживаться
или отключаться GitHub при неактивности репозитория.
Если SHA и digest совпадают с последним успешным деплоем, команда проверяет состояние всех постоянных
сервисов Compose, внешний readiness и фактический образ API.
При успехе миграции, Compose up и reload Nginx пропускаются (`UNCHANGED_SHA`);
при отказе выполняется обычное применение для восстановления стенда.
Мигратор ограничивает ожидание блокировки SQL десятью секундами, каждый SQL-запрос — 120 секундами
(серверные `lock_timeout` и `statement_timeout`, только для его соединений). Отказ завершает контейнер
с ошибкой, новая версия API не запускается; после устранения причины повторите доставку.
Долгую миграцию сначала проверьте отдельно и согласуйте изменение лимита; таймаут не откатывает
уже применённые предыдущими деплоями миграции.

### Лимит GitHub API на VDS

Команда на VDS запускается через `env -i` и выбирает успешный CI без `GH_TOKEN`; токен Actions
ей не передаётся. Токен входа в GHCR используется Docker отдельно. Анонимный GitHub REST API имеет
[лимит 60 запросов в час на исходящий IP](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#primary-rate-limit-for-unauthenticated-users).
Один выбор версии читает от одной до десяти страниц, поэтому четыре плановые сверки в час — это
4–40 запросов, плюс ручные запуски и другие обращения с того же IP.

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

Для KAN-122 (задачи) действует то же ограничение. Прежний API не знает маршрутов задач и не признаёт новые
статусы проектов, а при исключении участника проекта или пространства, его выходе и удалении участника не снимает
назначения задач: `tasks.assignee_id` останется у исключённого пользователя, записи в `task_history` не появится, и
при его возвращении назначение снова станет активным без истории. Внешний ключ на пользователя при исключении не
срабатывает: строку `users` не удаляют. На время отката до совместимой версии запретите через прежний API
исключения, выходы и удаление участников проекта и пространства и не допускайте повторное вступление исключённых
пользователей до возврата совместимой версии. Ручная очистка без фиксации каждого изменения состава не заменяет этот
запрет: после повторного вступления текущее членство уже не покажет, какие назначения пережили исключение. Старый
`ProjectsService.create` после миграции совместим по схеме: триггер `projects_key_fill` заполняет `key`, а
`projects_default_task_statuses` создаёт четыре статуса нового проекта. Однако прежний API не принимает выбранный
ключ и не возвращает `key`: запрос новой формы успешно создаёт проект, но триггер выводит ключ из названия и
занятости, а новая форма считает операцию завершённой, не сверяя сохранённый ключ. Проект может получить другой ключ,
который затем попадёт в номера задач; возврат новой версии выбор задним числом не исправит, а после первой задачи
`PATCH` не изменит ключ. Сгенерированный ключ не резервируется за пользователем: до исправления его может занять
другой проект, а исправление после первой задачи уже невозможно. Прежний `ProjectsService.update` тоже не знает
`key`: `PATCH` с `name`/`description` и `key` изменит только имя или описание и вернёт успех без `key`, тогда как
клиент ожидает смену ключа; если до возврата новой версии создать задачу, исправление ключа станет невозможно.
Поэтому на время отката до совместимой версии запретите создание проектов и `PATCH` с `key` через прежний API;
изменение только `name` или `description` разрешено. Не используйте вариант с серверным ключом и последующим
исправлением.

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

### Выкладка KAN-122 (задачи)

При прямой выкладке KAN-122 новый API требует `key` при создании проекта (`POST`), а `PATCH` с `key` меняет ключ,
пока в проекте нет задач; прежний клиент без `key` получит `400`. В `deploy/dev/compose.yml` нет сервиса web:
команда запускает фронтенд локально (`pnpm dev:web` с прокси на стенд), поэтому «обновить web» — значит обновить
локальные копии репозитория до того же коммита. Если web размещён на внешнем хостинге, согласуйте его обновление с
командой отдельно. Порядок выкладки:

1. Согласуйте с командой окно перехода и запретите на него создание проектов и `PATCH` с `key`. Пауза
   `/etc/messenger-dev/deploy-paused` сама пользовательские запросы не блокирует, а обычная команда `deploy` при
   ней отказывает: для доставки новой версии паузу снимают.
2. Сначала дождитесь доставки нового API из `main` (проверьте SHA в `/var/lib/messenger-dev/current.json`), затем
   обновите локальные web-клиенты до того же коммита и перезапустите их. Не обновляйте web раньше API: новый
   клиент ожидает `key` в ответах, а старый API его не возвращает и игнорирует при создании, поэтому проект может
   получить чужой ключ, который после первой задачи уже не исправить.
3. Через обновлённый web создайте пробный проект с выбранным ключом и убедитесь, что сохранённый ключ совпадает
   с выбранным (поле `key` в ответе и в открытом проекте).
4. Только после этого снимите запрет на создание проектов и изменение ключа.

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

## Логи и внешние уведомления

Сервисы и версии — в [Compose](./dev/compose.yml), переменные — в [шаблоне](./dev/.env.example),
настройки — в [monitoring/](./dev/monitoring). Alloy собирает только свой Compose-проект,
метки — `service` и `environment="dev"`. Docker-логи: `local`, 10 МБ × 3.
Alloy — доверенный контейнер с Docker socket; bind mount `:ro` не ограничивает методы Docker API.
Логи приложений не передаются в Grafana Cloud.

Loki: хранение `168h` с Compactor, ограничение поиска `168h`; физическое удаление chunks асинхронно
(по умолчанию дополнительная задержка 2 часа). Семь дней не ограничивают объём диска.
Для проверки коллегой запросите уникальный путь `/KAN50-probe-<дата-время>` и найдите 404:
`{service="nginx"} |= "KAN50-probe-<дата-время>"`. Не используйте в нём секреты.
В целевой конфигурации Nginx маскирует токены приглашений и исключает query string из access log;
error log для маршрутов приглашений выключен. Другие error logs могут содержать исходный URI.
Статус доставки этой конфигурации — в [README](./README.md#текущий-статус).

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

Наблюдение удаления логов начато `2026-12-11T00:18:46Z`; до истечения семи дней и задержки Compactor
фактическое удаление не подтверждено. Протокол ручной установки на VDS:
`/home/admin/kan50-a70c8d0/acceptance.log`, `acceptance.json`; root-метаданные —
`/var/lib/messenger-dev/manual-installation.json`. Оставшаяся приёмка перечислена в README.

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
