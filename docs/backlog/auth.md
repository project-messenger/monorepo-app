# Авторизация

[← к бэклогу](./README.md) · Jira: [KAN-51](https://project-group-11.atlassian.net/browse/KAN-51) (ADR и контракт),
[KAN-58](https://project-group-11.atlassian.net/browse/KAN-58) (реализация на бэкенде),
[KAN-78](https://project-group-11.atlassian.net/browse/KAN-78) (код подтверждения почты),
[KAN-56](https://project-group-11.atlassian.net/browse/KAN-56) (вход через GitHub)

## Зачем

Способ входа выбран: email и пароль, серверная сессия в `httpOnly`-cookie —
[ADR-0013](../adr/0013-auth-server-session.md). Бэкенд сделан в KAN-58: регистрация, вход, выход и `GET /api/auth/me`
работают по контракту. В KAN-78 добавлен код из письма: сессия только после него —
[ADR-0017](../adr/0017-email-verification-code.md). В KAN-56 добавлен вход через GitHub (OAuth2 GitHub App): `GET /api/auth/github` и
`GET /api/auth/github/callback`, одноразовый `state` в Redis и cookie, таблица `user_github_accounts`, привязка по
`github_id` или подтверждённому основному email; контракт и поток — в
[`docs/auth-flows.md`](../auth-flows.md#вход-через-github). Здесь — что осталось.

## Бэкенд

Сделано в [KAN-124](https://project-group-11.atlassian.net/browse/KAN-124): публичные маршруты входа, регистрации,
подтверждения почты, сброса пароля и регистрации по ссылке приглашения ограничены по частоте на `@nestjs/throttler`
с Redis-хранилищем ([`apps/api/src/rate-limit/`](../../apps/api/src/rate-limit/)): фиксированные окна отдельно по IP
и по IP + email, общие счётчики всех экземпляров API, `429` с `errorCode: rate_limited` и заголовками
`Retry-After` / `X-RateLimit-*` до валидации и обработчика, fail-open при недоступном Redis,
`RATE_LIMIT_ENABLED=false` для полного отключения и `TRUST_PROXY` для `X-Forwarded-For` за Nginx. Лимиты и детали —
в [`apps/api/README.md`](../../apps/api/README.md#ограничение-частоты-запросов).

- [ ] Когда поднимем стоимость хеширования (`password.logN`), при входе перехешировать старые пароли:
      `PasswordHasher.needsRehash()`. Пока все хеши с одинаковыми параметрами, это не нужно.
- [ ] «Выйти со всех устройств» — отдельной задачей, см. «Последствия» в ADR-0013 и ADR-0017.

## Фронтенд

- [ ] Страниц входа и регистрации ещё нет: `features/auth` — заготовка из шаблона. В настоящей форме входа нет
      «Запомнить меня»: в контракте её нет, срок сессии один для всех.
- [ ] Регистрация больше не входит: после 202 — экран ввода кода, пароль из формы держим в памяти до ввода кода; вход
      неподтверждённого аккаунта отвечает 403 `email_not_verified` (и присылает код) — тоже показать экран кода.
      Отсчёт 60 с до «Отправить ещё раз» фронтенд ведёт сам: `verify-email/resend` всегда отвечает 204.
      [KAN-87](https://project-group-11.atlassian.net/browse/KAN-87), ADR-0017.

## WebSocket

Решение — [ADR-0013, «WebSocket после выхода»](../adr/0013-auth-server-session.md#websocket-после-выхода).

Сделано в [KAN-95](https://project-group-11.atlassian.net/browse/KAN-95) ([ADR-0018](../adr/0018-websocket-gateway.md)):
вход по cookie, комнаты `user:<userId>` и `session:<sessionId>`, отключение сокетов при выходе, при входе с заменой
сессии, по сроку сессии и при `revokeAll()`. Осталось:

- [ ] Выход из канала или удаление из него — сервер выводит соединения пользователя из комнаты этого канала (не
      отключает: остальные каналы продолжают работать).
- [ ] Фронтенд после отключения сервером проверяет `GET /api/auth/me` и либо уходит на вход, либо подключается
      заново; на `connect_error` — см. «Последствия» ADR-0018.
- [ ] «Выйти со всех устройств» (эндпоинта ещё нет), смена и сброс пароля — удалять сессии через
      `SessionService.revokeAll()`: оно удаляет сессии через `DrizzleSessionStore`, и сокеты закроются сами.
