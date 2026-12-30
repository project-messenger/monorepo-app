# События WebSocket в `@app/shared`

[← к бэклогу](./README.md) · Jira: [KAN-95](https://project-group-11.atlassian.net/browse/KAN-95) (интерфейсы, сделано),
[KAN-96](https://project-group-11.atlassian.net/browse/KAN-96) (первые события)

## Зачем

Realtime в ТЗ — socket.io. Swagger описывает только HTTP, поэтому события WebSocket (названия и формат данных) нужно
описать отдельно, и это главная работа для `@app/shared`: его импортируют и бэкенд, и фронтенд, значит при изменении
события TypeScript подсветит обе стороны.

Отдельный документ (например, AsyncAPI) не нужен: для одной монорепы на TypeScript типов в `@app/shared` достаточно.
Для фронтенда справочник событий генерируется в [`docs/websocket.md`](../websocket.md) из реестра
`packages/shared/src/socket-docs.ts` (`pnpm --filter @app/shared docs:generate`); при добавлении события обновляйте
реестр вместе со схемой.

## Что сделать

Первые события сделаны в KAN-96 ([ADR-0019](../adr/0019-direct-messages.md)): `message:send`, `message:sync`,
`message:new` и `exception` — схемы в `packages/shared/src/schemas/message.ts`, проверка прав на каждое событие,
выход из комнат после исключения, `clientId` против дублей. Осталось — в задачах своих функций:

- [x] `message:updated` и поля `editedAt`, `deletedAt` — правка и мягкое удаление сообщений (KAN-148, KAN-153).
- [x] `reactions` — реакции на сообщения, поле `reactions: MessageReaction[]` (KAN-151, ADR-0028; формат
      `{ emoji, userIds }` — KAN-170, ADR-0034).
- [x] Ответы в ветках: `parentId`, `replyCount`, `lastReplyAt` и `replyParticipantIds` у `Message` (KAN-123).
- [ ] `ai:stream` — задача ИИ-ассистента.
- [x] Каналы и групповые переписки: те же события, свой `kind` в таблице `conversations` (ADR-0019; KAN-106,
      KAN-107).

## Набросок контракта (из прототипа KAN-33)

Прототип проверял только новые сообщения (`message:send`, `message:new`, догрузку). Номера `seq`/`changeSeq`,
изменения, треды и стриминг добавлены по решениям [ADR-0011](../adr/0011-realtime-messaging.md) и в прототипе не
проверялись.
Сделанная часть уже в `@app/shared` и отличается от наброска: `channelId` стал `conversationId`, ack с ошибкой
отвечает кодом из `MessageErrorSchema`. Остальное — ориентир для задач выше.

```ts
type Message = {
  id: string // bigint из Postgres приходит строкой: number в JS точен только до 2^53
  seq: string // место в ленте канала, выдаётся при создании
  changeSeq: string // номер последнего изменения в канале; догрузка идёт по нему
  clientId: string // uuid от клиента, уникален вместе с userId
  userId: string
  channelId: string
  parentId: string | null // id исходного сообщения, если это ответ в треде
  text: string // пустой у удалённого
  createdAt: string // ISO
  editedAt: string | null
  deletedAt: string | null // удаление мягкое: строка остаётся, чтобы догрузка могла сообщить об удалении
  reactions: { emoji: string; userIds: string[] }[] // KAN-151, KAN-170: фиксированная палитра, userIds в порядке created_at, user_id
}

type Ack<T> = (response: ({ ok: true } & T) | { ok: false; error: string }) => void

interface ClientToServerEvents {
  'message:send': (
    payload: { channelId: string; clientId: string; parentId: string | null; text: string },
    ack: Ack<{ message: Message }>,
  ) => void
  'message:sync': (
    payload: { channelId: string; afterChangeSeq: string | null },
    ack: Ack<{ messages: Message[]; hasMore: boolean; lastChangeSeq: string }>,
  ) => void
}

interface ServerToClientEvents {
  'message:new': (message: Message) => void
  'message:updated': (message: Message) => void // правка, удаление, реакции — текущее состояние целиком
  'ai:stream': (payload: { channelId: string; requestId: string; delta: string }) => void // без БД, только живым
}
```

- `message:send` на повтор с тем же `clientId` отвечает `ok: true` с уже сохранённым сообщением и рассылает его
  ещё раз: вдруг сервер упал до рассылки. Клиенты заменяют сообщение по `id`.
- `message:new` получают все в комнате канала, кроме отправляющего сокета: отправитель узнаёт результат из ack.
- `message:sync` клиент вызывает на каждом `connect`, пока `hasMore`. Ответ — текущее состояние сообщений, изменённых
  после `afterChangeSeq`. Клиент заменяет сообщение по `id`, если `changeSeq` новее. Свой номер клиент двигает только
  без дыр, а после последней порции ставит `lastChangeSeq`. Дыра в номерах живых событий — тоже повод для догрузки
  (подробно — в ADR-0011, «Номер клиента»).
- Ответы в треде — те же `message:new` / `message:updated` с `parentId`. В ленте канала клиент их не показывает, а
  под исходным сообщением обновляет счётчик ответов.
- `ai:stream` — куски ответа ИИ во время генерации. Готовый ответ приходит обычным `message:new`.
