import type { ZodType } from "zod";
import {
  MessageSchema,
  SendMessageAckSchema,
  SendMessagePayloadSchema,
  SyncMessagesAckSchema,
  SyncMessagesPayloadSchema,
  type MessageError,
} from "./schemas/message.ts";
import {
  NotificationChangedSchema,
  SocketExceptionSchema,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from "./socket-events.ts";

/**
 * Documentation of the socket.io contract for the frontend, rendered into
 * `docs/websocket.md` by `pnpm --filter @app/shared docs:generate`.
 *
 * This is the only place where event descriptions live; names and schemas
 * still belong to `socket-events.ts` and `schemas/message.ts`. The mapped
 * `satisfies` types below make a missing or extra event a type error, and
 * the schema types must match the event's payload and ack.
 */

type ClientEventDoc<K extends keyof ClientToServerEvents> = {
  summary: string;
  notes?: readonly string[];
  payload: {
    schema: ZodType<Parameters<ClientToServerEvents[K]>[0]>;
    typeName: string;
    /** Descriptions of the schema's top-level fields, by field name. */
    fields: Readonly<Record<string, string>>;
  };
  ack: {
    schema: ZodType<Parameters<Parameters<ClientToServerEvents[K]>[1]>[0]>;
    typeName: string;
    /** Descriptions of the `ok: true` branch's fields, by field name. */
    fields: Readonly<Record<string, string>>;
    /** Descriptions of the `ok: false` branch's error codes. */
    errorDescriptions?: Readonly<Record<string, string>>;
  };
};

type ServerEventDoc<K extends keyof ServerToClientEvents> = {
  summary: string;
  notes?: readonly string[];
  payload: {
    schema: ZodType<Parameters<ServerToClientEvents[K]>[0]>;
    typeName: string;
    /** Descriptions of the schema's top-level fields, by field name. */
    fields: Readonly<Record<string, string>>;
  };
};

/** Shared by every event whose ack can fail with `MessageError`. */
export const messageErrorDescriptions = {
  invalid_payload:
    "Payload не прошёл схему, `clientId` уже занят в другой переписке, `savedFrom` отправлен не в своё «Избранное» или `parentId` указывает не на корневое пользовательское сообщение этой же переписки (ответ на ответ, системное или чужое сообщение). Ошибка клиента, не повторять.",
  not_found:
    "Переписки нет или пользователь не в ней (в том числе уже не в её пространстве); или `savedFrom` указывает на недоступную пользователю переписку или сообщение.",
  read_only:
    "Собеседник вышел из пространства: переписку можно читать, но не писать.",
  unavailable:
    "Сервер не смог выполнить запрос (например, база недоступна). Повторить с тем же `clientId`.",
} satisfies Record<MessageError, string>;

/** `message:sync` has no `clientId`: the same error codes need their own retry text. */
export const syncMessageErrorDescriptions = {
  ...messageErrorDescriptions,
  invalid_payload: "Payload не прошёл схему. Ошибка клиента, не повторять.",
  not_found:
    "Переписки нет или пользователь не в ней (в том числе уже не в её пространстве).",
  unavailable:
    "Сервер не смог выполнить запрос (например, база недоступна). Повторить `message:sync` с тем же `afterChangeSeq`.",
} satisfies Record<MessageError, string>;

export const clientToServerEventDocs = {
  "message:send": {
    summary:
      "Отправить сообщение в переписку (корневое или ответ в ветке). Ack — сохранённое сообщение или ошибка.",
    notes: [
      "`message:new` получают другие участники переписки и другие вкладки отправителя; отправляющий сокет получает только ack.",
      "Ack с `ok: true` тоже содержит изменение: если `message.changeSeq` больше номера клиента + 1 (например, у клиента №5, пропущено №6, а своё №7 пришло в ack), нужно вызвать `message:sync` с номером клиента (№5). Старый или повторный номер (меньше или равен номеру клиента) пропуском не считается.",
      "Повтор с тем же `clientId` не создаёт дубль: сервер вернёт уже сохранённое сообщение (с его `parentId` и актуальной сводкой ветки у корня) и разошлёт `message:new` ещё раз. Сводка корня в ответе на повтор и в повторном `message:new` не сопровождается `lastChangeSeq` снимка, поэтому не используйте её для обновления локальной сводки ветки: для точной сводки перечитайте HTTP-историю переписки.",
      "Ack может не прийти, если пропала связь: вызывайте `socket.timeout(ms).emitWithAck(...)` и при таймауте или `unavailable` повторяйте с тем же `clientId`.",
      "`savedFrom` — ссылка на исходное сообщение при сохранении в своё «Избранное» (`conversationId` и `messageId` вместе). Сервер проверяет доступ к источнику в момент отправки и берёт текст копии из исходного сообщения в БД, а не из поля `text`; после отправки ссылка доступ к источнику не даёт, а копия текста остаётся. Если оригинал удалён, ссылка очищается, а копия приходит изменённой (с новым `changeSeq`) в `message:sync`.",
      "`parentId` делает сообщение ответом в ветке: это обычное сообщение той же переписки с тем же счётчиком `seq`/`changeSeq`, комнатой `chat:<id>` и идемпотентностью по `clientId`. Отдельной комнаты ветки нет; живое обновление сводки у родителя — по `message:new` ответа с его `parentId`, отдельного `message:updated` для родителя нет.",
    ],
    payload: {
      schema: SendMessagePayloadSchema,
      typeName: "SendMessagePayload",
      fields: {
        conversationId: "Id переписки.",
        clientId: "UUID, созданный клиентом (`crypto.randomUUID()`).",
        text: "Текст сообщения; сервер обрежет пробелы по краям. Запрещён символ `U+0000`. При переданном `savedFrom` не используется: текст копии сервер берёт из исходного сообщения в БД.",
        savedFrom:
          "Необязательно, только в своём «Избранном»: `{ conversationId, messageId }` — исходная переписка и сообщение. `messageId` — десятичная строка. Текст копии берётся из исходного сообщения в БД.",
        parentId:
          "Необязательно: `id` корневого пользовательского сообщения этой же переписки (десятичная строка), если это ответ в ветке. Без поля — корневое сообщение. Ответ на ответ, системное или чужое сообщение отклоняется `invalid_payload`.",
      },
    },
    ack: {
      schema: SendMessageAckSchema,
      typeName: "SendMessageAck",
      fields: {
        ok: "Успешный ответ.",
        message:
          "Сохранённое сообщение; формат — `Message`, см. событие `message:new`.",
      },
      errorDescriptions: messageErrorDescriptions,
    },
  },
  "message:sync": {
    summary: "Что изменилось в переписке после номера `afterChangeSeq`.",
    notes: [
      "Вызывать на каждом `connect` для каждой открытой переписки, а также если `changeSeq` в `message:new` или в ack `message:send` больше номера клиента + 1 (изменение пропущено). Старый или повторный номер (меньше или равен номеру клиента) пропуском не считается.",
      "Пока `hasMore`, запрашивать следующую порцию с `afterChangeSeq` последнего сообщения. После последней порции номер клиента становится `lastChangeSeq`.",
      "Возвращает все изменённые сообщения переписки, включая ответы в ветках: у корней — актуальная сводка треда (`replyCount`, `lastReplyAt`, `replyParticipantIds`), у ответов — `replyCount: 0`, `lastReplyAt: null`, `replyParticipantIds: []`. Сводка корня приходит только вместе с самим корнем: новый ответ не меняет `changeSeq` корня, поэтому если корень уже был загружен до `afterChangeSeq` и его `changeSeq` не изменился после курсора, в эту порцию он не попадёт и его сводка не обновится — для точной сводки таких корней перечитайте HTTP-историю переписки. Если же `changeSeq` корня изменился после курсора (например, у сохранённой копии очистилась ссылка на удалённый оригинал), корень вернётся с актуальной сводкой. По возвращённым ответам клиент обновляет открытые ветки после переподключения.",
    ],
    payload: {
      schema: SyncMessagesPayloadSchema,
      typeName: "SyncMessagesPayload",
      fields: {
        conversationId: "Id переписки.",
        afterChangeSeq:
          "Номер изменения, до которого у клиента есть все изменения; `null` — с начала.",
      },
    },
    ack: {
      schema: SyncMessagesAckSchema,
      typeName: "SyncMessagesAck",
      fields: {
        ok: "Успешный ответ.",
        messages:
          "Текущее состояние сообщений, изменённых после номера: массив `Message` (корни и ответы), сначала самые старые изменения.",
        hasMore: "Есть ли ещё порции.",
        lastChangeSeq: "Счётчик изменений переписки на момент чтения.",
      },
      errorDescriptions: syncMessageErrorDescriptions,
    },
  },
} satisfies { [K in keyof ClientToServerEvents]: ClientEventDoc<K> };

export const serverToClientEventDocs = {
  "message:new": {
    summary:
      "Новое сообщение в переписке (в том числе ответ в ветке), участником которой является пользователь.",
    notes: [
      "Если `changeSeq` больше номера клиента + 1, изменение пропущено — вызвать `message:sync`. Старый или повторный номер (меньше или равен номеру клиента) пропуском не считается.",
      "Отправляющему сокету не приходит: результат отправки он берёт из ack `message:send`.",
      "Ответ приходит в ту же комнату `chat:<id>` с `parentId` (в своём «Избранном» добавляется `user:<id>`); отдельной комнаты ветки нет. Событие ответа не меняет `changeSeq` корня: клиент обновляет счётчик и авторов у родителя по `parentId`, а точную сводку получает в HTTP-истории (или в `message:sync`, только если в порцию попал сам корень).",
      "Повтор `message:send` с тем же `clientId` рассылает `message:new` ещё раз. Повторно полученное событие с уже обработанным `id` не учитывайте в счётчике и авторах родителя второй раз, но применяйте сообщение, если его `changeSeq` больше сохранённого (например, у копии очистилась ссылка `savedFrom`); при `changeSeq`, равном номеру клиента + 1, это не пропуск: примените событие, не вызывая `message:sync`. Сводка корня из повторного события не содержит `lastChangeSeq` снимка — не используйте её для обновления локальной сводки ветки, а перечитайте HTTP-историю переписки.",
      "Если корень загружен из ответа с `lastChangeSeq` (HTTP-страница истории или `message:sync`), ответ с `seq` не больше этого `lastChangeSeq` уже входит в полученную сводку корня и не должен увеличивать счётчик повторно, даже если его `message:new` пришло после ответа.",
      "Если `message:new` ответа обработан раньше, чем пришёл HTTP-ответ или `message:sync` со снимком, сделанным до этого ответа (`seq` ответа больше `lastChangeSeq` снимка), снимок этого ответа ещё не содержит: не перезаписывайте им сводку корня — сохраните изменения новее `lastChangeSeq` снимка или перечитайте сводку.",
    ],
    payload: {
      schema: MessageSchema,
      typeName: "Message",
      fields: {
        id: "Id сообщения.",
        conversationId: "Id переписки.",
        seq: "Место сообщения в переписке; выдаётся один раз.",
        changeSeq: "Номер последнего изменения в переписке.",
        clientId:
          "UUID, который создал отправитель; по нему сопоставить с ожидающим сообщением.",
        kind: "`user` — написал человек, `system` — создал сервер.",
        userId: "Автор сообщения; `null` для системного.",
        text: "Текст сообщения.",
        savedFrom:
          "Источник сохранённой копии `{ conversationId, messageId }` или `null`. Ссылка не даёт доступа к оригиналу; если оригинал недоступен или удалён, копия текста остаётся (при удалении `savedFrom` становится `null`, и копия приходит в `message:sync` с новым `changeSeq`).",
        parentId:
          "`id` корневого сообщения, если это ответ в ветке; `null` для корневого. Десятичная строка.",
        replyCount:
          "Для корня — число ответов в ветке (целое ≥ 0); у ответа всегда `0`.",
        lastReplyAt:
          "Для корня — время последнего ответа (ISO 8601) или `null`, если ответов нет; у ответа всегда `null`.",
        replyParticipantIds:
          "Для корня — уникальные `userId` авторов ответов, от недавних к ранним; у ответа всегда `[]`.",
        createdAt: "Время создания, ISO 8601.",
      },
    },
  },
  "notification:changed": {
    summary: "Изменилось уведомление о приглашении. Событие получают все соединения адресата.",
    notes: [
      "Событие отправляется после фиксации изменения в БД. Перечитайте уведомления и входящие приглашения по HTTP также после подключения и переподключения.",
    ],
    payload: {
      schema: NotificationChangedSchema,
      typeName: "NotificationChanged",
      fields: {
        kind: "Создано (`created`), прочитано (`read`) или удалено (`removed`).",
        invitationId: "UUID входящего приглашения.",
      },
    },
  },
  exception: {
    summary:
      "Сервер отклонил событие до обработчика; ack при этом не вызывается.",
    notes: [
      "Если пришёл `exception` со `statusCode: 401`, обрабатывайте как `connect_error` `unauthorized`: проверить `GET /api/auth/me`. При 401 отправить пользователя на вход. При 200 переподключить сокет по docs/adr/0013-auth-server-session.md: если сокет уже отключён — вызвать `socket.connect()`; если ещё подключён — дождаться события `disconnect` не дольше заданного таймаута и затем вызвать `socket.connect()`, а по истечении таймаута вызвать `socket.disconnect()`, затем `socket.connect()`. Если проверка не дала 401 или 200 (сетевая ошибка или 5xx), повторить её с паузой до 401 или 200. Восстановление после `exception` привязывайте к соединению, в котором он пришёл (или объедините с обработкой `disconnect`), чтобы устаревший таймаут не отключил уже новое соединение. Сервер обычно закрывает старый сокет сразу, но при потере межсерверного сообщения это может занять до проверки таймера сессии.",
      "У ack всегда должен быть таймаут: при отказе guard'а ack не придёт.",
    ],
    payload: {
      schema: SocketExceptionSchema,
      typeName: "SocketException",
      fields: {
        status: "Всегда `error`.",
        message: "Текст ошибки для разработчика.",
        statusCode: "HTTP-подобный код; `401` — сессия закончилась.",
        errorCode: "Код ошибки приложения, если есть.",
      },
    },
  },
} satisfies { [K in keyof ServerToClientEvents]: ServerEventDoc<K> };
