import { z, type ZodType } from "zod";
import { ConversationReadStateSchema } from "./schemas/conversation.ts";
import { GithubPullRequestsUpdatedPayloadSchema } from "./schemas/github.ts";
import {
  MessageSchema,
  SendMessageAckSchema,
  SendMessagePayloadSchema,
  SyncMessagesAckSchema,
  SyncMessagesPayloadSchema,
  type MessageError,
} from "./schemas/message.ts";
import { NotificationChangedSchema } from "./schemas/notification.ts";
import {
  MessagePinnedPayloadSchema,
  MessageUnpinnedPayloadSchema,
} from "./schemas/pin.ts";
import {
  BoardColumnSchema,
  TaskCardSchema,
  TaskDeletedPayloadSchema,
  TaskMoveResultSchema,
} from "./schemas/task.ts";
import { ThreadStateUpdatedPayloadSchema } from "./schemas/thread.ts";
import {
  TypingChangedPayloadSchema,
  TypingSetPayloadSchema,
} from "./schemas/typing.ts";
import {
  SocketExceptionSchema,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from "./socket-events.ts";

/**
 * Documentation of the socket.io contract for the frontend, rendered into
 * `docs/websocket.md` by `pnpm --filter @app/shared docs:generate`.
 *
 * This is the only place where event descriptions live; names and schemas
 * still belong to `socket-events.ts` and `schemas/`. The mapped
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
} & (Parameters<ClientToServerEvents[K]> extends [
  unknown,
  (answer: infer Ack) => void,
]
  ? {
      ack: {
        schema: ZodType<Ack>;
        typeName: string;
        /** Descriptions of the `ok: true` branch's fields, by field name. */
        fields: Readonly<Record<string, string>>;
        /** Descriptions of the `ok: false` branch's error codes. */
        errorDescriptions?: Readonly<Record<string, string>>;
      };
    }
  : { ack?: never });

type ServerEventDoc<K extends keyof ServerToClientEvents> = {
  summary: string;
  notes?: readonly string[];
  payload: {
    schema: ZodType<Parameters<ServerToClientEvents[K]>[0]>;
    typeName: string;
    /** Descriptions of the schema's top-level fields, by field name. */
    fields: Readonly<Record<string, string>>;
    /** Field description overrides per union variant, by discriminator. */
    variantFields?: Readonly<
      Record<string, Readonly<Record<string, string>>>
    >;
  };
};

/** Shared by every event whose ack can fail with `MessageError`. */
export const messageErrorDescriptions = {
  invalid_payload:
    "Payload не прошёл схему, `clientId` уже занят в другой переписке, `savedFrom` отправлен не в своё «Избранное», `parentId` указывает не на корневое пользовательское или integration-сообщение этой же переписки (ответ на ответ, системное, удалённое или чужое сообщение), или `<@userId>` в тексте называет неизвестного пользователя либо пользователя без доступа к этой переписке. Ошибка клиента, не повторять.",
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
        text: "Текст сообщения: исходный Markdown-подмножества с упоминаниями `<@userId>` (правила и безопасный рендер — [Форматирование сообщений](./message-formatting.md)). Сервер обрежет пробелы по краям, хранит текст как есть и не рендерит HTML; лимит 4000 символов считается вместе с разметкой. Запрещён символ `U+0000`. Упомянутый `<@userId>` должен существовать и иметь доступ к переписке, иначе ack — `invalid_payload` (в read-only DM `read_only` проверяется раньше). При переданном `savedFrom` не используется: текст копии сервер берёт из исходного сообщения в БД.",
        savedFrom:
          "Необязательно, только в своём «Избранном»: `{ conversationId, messageId }` — исходная переписка и сообщение. `messageId` — десятичная строка. Текст копии берётся из исходного сообщения в БД.",
        parentId:
          "Необязательно: `id` корневого пользовательского или integration-сообщения этой же переписки (десятичная строка), если это ответ в ветке. Без поля — корневое сообщение. Ответ на ответ, системное, удалённое или чужое сообщение отклоняется `invalid_payload`.",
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
      "Изменения реакций меняют `changeSeq` сообщения, поэтому приходят в `message:sync` с актуальными `reactions` и `reactedByMe` для этого пользователя (реакции переживают переподключение и перезагрузку страницы).",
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
  "typing:set": {
    summary:
      "Сообщить, что пользователь печатает или перестал печатать в переписке или в одной из её веток. Событие эфемерное, в БД не сохраняется, отправляется без ack.",
    notes: [
      "Отправляется без ack: сервер не отвечает ни при успехе, ни при отказе (неверный payload, нет доступа, переписка только для чтения или невалидный `parentId`).",
      "Сервер проверяет доступ к переписке так же, как `message:send` (включая `read_only` для DM, где собеседник вышел из пространства), и при отказе ничего не рассылает.",
      "`parentId` необязателен: `null` или отсутствие поля — пользователь печатает в основной ленте переписки; id корневого сообщения — печатает в этой ветке. Для `parentId` сервер проверяет, что это живое корневое `user` или `integration`-сообщение этой же переписки (ответ на ответ, системное, удалённое, чужое или несуществующее сообщение — событие молча игнорируется, без ack).",
      "`typing:changed` получают все остальные сокеты в комнате `chat:<conversationId>`, кроме отправившего: другие участники и другие вкладки того же пользователя. Отдельной комнаты ветки нет (ADR-0011): событие приходит в ту же комнату с тем же `parentId`, а клиент показывает индикатор в основной ленте только для `parentId: null` и в открытой ветке — только для её корня. Отправляющий сокет не получает ни `typing:changed`, ни ack.",
      "Другие вкладки автора получают `typing:changed` с его `userId`: клиент должен пропускать события, где `userId` совпадает с текущим пользователем, иначе покажет «вы печатаете».",
      "В БД ничего не пишется, `seq` и `changeSeq` не меняются, в `message:sync` событие не попадает; повторная или задержанная доставка не критична.",
      "Ограничение частоты отправки и локальный таймаут индикатора — на стороне фронтенда.",
    ],
    payload: {
      schema: TypingSetPayloadSchema,
      typeName: "TypingSetPayload",
      fields: {
        conversationId: "Id переписки.",
        isTyping: "`true` — начал печатать, `false` — перестал печатать.",
        parentId:
          "Id корневого сообщения ветки (строка с числом), если пользователь печатает в ветке; `null` или не передано — печатает в основной ленте переписки.",
      },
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
      "Повтор `message:send` с тем же `clientId` рассылает `message:new` ещё раз; если у сообщения уже есть реакции или корень имеет подписчиков, событие персонализировано — каждый сокет получает свой `reactedByMe`, `threadSubscribed` и `threadUnreadCount` (сокет, получивший ack, события не получает). Повторно полученное событие с уже обработанным `id` не учитывайте в счётчике и авторах родителя второй раз, но применяйте сообщение, если его `changeSeq` больше сохранённого (например, у копии очистилась ссылка `savedFrom`); при `changeSeq`, равном номеру клиента + 1, это не пропуск: примените событие, не вызывая `message:sync`. Сводка корня из повторного события не содержит `lastChangeSeq` снимка — не используйте её для обновления локальной сводки ветки, а перечитайте HTTP-историю переписки.",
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
        kind: "`user` — написал человек, `system` — создал сервер, `integration` — событие GitHub без автора.",
        userId:
          "Автор сообщения; `null` для системного или integration-сообщения.",
        text: "Текст сообщения: исходный Markdown-подмножества с упоминаниями `<@userId>` (правила — [Форматирование сообщений](./message-formatting.md)); сервер не рендерит HTML. Удалённое сообщение приходит с пустой строкой.",
        mentions:
          "Актуальные упоминания сообщения: уникальные по `userId` пары `{ userId, name }` с текущим отображаемым именем пользователя; у `system`, `integration` и удалённых сообщений всегда `[]`.",
        reactions:
          "Актуальные реакции живого пользовательского сообщения: массив `{ emoji, count, reactedByMe }` без повторов эмодзи в порядке фиксированной палитры (`👍`, `❤️`, `😂`, `🎉`, `👀`, `✅`); только эмодзи с `count > 0`. `count` — число пользователей, `reactedByMe` — поставил ли эту реакцию текущий получатель. У сообщения без реакций, а также у `system`, `integration` и удалённых всегда `[]`.",
        savedFrom:
          "Источник сохранённой копии `{ conversationId, messageId }` или `null`. Ссылка не даёт доступа к оригиналу; если оригинал недоступен или удалён, копия текста остаётся (при удалении `savedFrom` становится `null`, и копия приходит в `message:sync` с новым `changeSeq`).",
        editedAt:
          "Время последней правки (ISO 8601) или `null`, если сообщение не редактировали. История правок не хранится.",
        deletedAt:
          "Время мягкого удаления (ISO 8601) или `null` для живого сообщения. У удалённого сообщения `text` пустой, `seq` прежний, `changeSeq` новый; восстановления нет.",
        parentId:
          "`id` корневого сообщения, если это ответ в ветке; `null` для корневого. Десятичная строка. После мягкого удаления корня новые ответы в ветке запрещены; существующие ответы остаются.",
        replyCount:
          "Для корня — число ответов в ветке (целое ≥ 0); у ответа всегда `0`.",
        lastReplyAt:
          "Для корня — время последнего ответа (ISO 8601) или `null`, если ответов нет; у ответа всегда `null`.",
        replyParticipantIds:
          "Для корня — уникальные `userId` авторов ответов, от недавних к ранним; у ответа всегда `[]`.",
        threadSubscribed:
          "Подписан ли текущий получатель на ветку корня (KAN-158). Подписка ручная; у ответа и системного сообщения всегда `false`.",
        threadUnreadCount:
          "Число живых чужих ответов в ветке корня с `seq` выше отметки прочитанного подписчика; `0` без подписки и у ответов. Не входит в `unreadCount` переписки.",
        createdAt: "Время создания, ISO 8601.",
      },
    },
  },
  "message:updated": {
    summary:
      "Сообщение изменено: отредактировано, мягко удалено или изменены его реакции. Приходит в комнату переписки после коммита HTTP-запроса.",
    notes: [
      "Событие содержит текущее состояние сообщения целиком; поля сообщения (текст, правку, реакции и т. п.) применяйте, только если `changeSeq` больше сохранённого у клиента (старое или задержавшееся событие не откатит правку). Это правило не распространяется на `threadSubscribed` и `threadUnreadCount`: изменение подписки не меняет `changeSeq` корня, поэтому задержанный снимок этих полей может быть старше `thread:state_updated`; не применяйте их по `changeSeq`, а при сомнении в порядке перечитайте HTTP-историю переписки (`GET /api/conversations/:id/messages`).",
      "Приходит всем сокетам комнаты `chat:<conversationId>`, включая другие вкладки автора и отправивший HTTP-запрос сокет; в «Избранном» дополнительно шлётся в `user:<id>`. Живой ответ HTTP-запроса и событие могут прийти в любом порядке — сверяйте `changeSeq`.",
      "Повторный `DELETE` того же сообщения автором возвращает тот же tombstone с тем же `changeSeq` и снова рассылает `message:updated` (как повтор `message:send`): клиент с уже применённым `changeSeq` его игнорирует, а тот, кто пропустил рассылку, догоняет состояние.",
      "После мягкого удаления `deletedAt` не `null`, `text` пустой, `seq` прежний; `editedAt` остаётся прежним. Восстановления нет; реакции при удалении очищаются, поэтому `reactions` у tombstone всегда `[]`.",
      "Правка не меняет `seq`, `createdAt`, `parentId`, `savedFrom` и сводку ветки у корня; событие не меняет `changeSeq` ответов. Если корень был в ветке, его сводка приходит актуальной.",
      "Добавление и удаление реакции (`PUT`/`DELETE /api/conversations/:id/messages/:messageId/reactions`) меняют `reactions` и `changeSeq`, но не `seq`, `text`, `editedAt` и `createdAt`. Повтор уже существующей реакции или удаление отсутствующей идемпотентны: `changeSeq` не меняется, но событие рассылается снова с текущим состоянием.",
      "Если у сообщения есть реакции или корень имеет подписчиков на ветку, событие персонализировано для получателя: каждый сокет получает одно и то же состояние сообщения, но со своими `reactedByMe`, `threadSubscribed` и `threadUnreadCount` (поэтому все вкладки одного пользователя видят одинаково). Без реакций и подписчиков рассылка обычная, `reactions: []`, `threadSubscribed: false`, `threadUnreadCount: 0`. `threadSubscribed` и `threadUnreadCount` — снимок состояния подписки на момент формирования события, а не часть упорядоченного по `changeSeq` состояния: если параллельно пришло более новое состояние подписки или порядок событий неясен, перечитайте корень через HTTP-историю переписки.",
      "При мягком удалении оригинала у сохранённых копий очищается `savedFrom` и меняется `changeSeq`; копия придёт в `message:sync` своей переписки (отдельного события в комнату копии нет).",
      "Мягкое удаление закреплённого сообщения снимает закреп и дополнительно рассылает `message:unpinned` в ту же комнату (после `message:updated`).",
    ],
    payload: {
      schema: MessageSchema,
      typeName: "Message",
      fields: {
        id: "Id сообщения.",
        conversationId: "Id переписки.",
        seq: "Место сообщения в переписке; не меняется при правке и удалении.",
        changeSeq: "Номер последнего изменения в переписке.",
        clientId:
          "UUID, который создал отправитель; по нему сопоставить с ожидающим сообщением.",
        kind: "`user` — написал человек, `system` — создал сервер, `integration` — событие GitHub без автора.",
        userId:
          "Автор сообщения; `null` для системного или integration-сообщения.",
        text: "Текст сообщения: исходный Markdown-подмножества с упоминаниями `<@userId>` (правила — [Форматирование сообщений](./message-formatting.md)); пустая строка у удалённого сообщения.",
        mentions:
          "Актуальные упоминания сообщения: уникальные по `userId` пары `{ userId, name }`; после правки список пересчитан, у удалённого сообщения всегда `[]`.",
        reactions:
          "Актуальные реакции сообщения `{ emoji, count, reactedByMe }` в порядке фиксированной палитры; после реакции или удаления пересчитаны, у удалённого сообщения и сообщений без реакций всегда `[]`.",
        savedFrom:
          "Источник сохранённой копии `{ conversationId, messageId }` или `null`.",
        editedAt:
          "Время последней правки (ISO 8601) или `null`, если сообщение не редактировали.",
        deletedAt:
          "Время мягкого удаления (ISO 8601) или `null` для живого сообщения.",
        parentId:
          "`id` корневого сообщения, если это ответ в ветке; `null` для корневого.",
        replyCount:
          "Для корня — число ответов в ветке (целое ≥ 0); у ответа всегда `0`.",
        lastReplyAt:
          "Для корня — время последнего ответа (ISO 8601) или `null`, если ответов нет; у ответа всегда `null`.",
        replyParticipantIds:
          "Для корня — уникальные `userId` авторов ответов, от недавних к ранним; у ответа всегда `[]`.",
        threadSubscribed:
          "Подписан ли текущий получатель на ветку корня (KAN-158); у ответа всегда `false`.",
        threadUnreadCount:
          "Число живых чужих ответов в ветке корня выше отметки прочитанного подписчика; `0` без подписки и у ответов.",
        createdAt: "Время создания, ISO 8601.",
      },
    },
  },
  "message:pinned": {
    summary:
      "Сообщение закреплено в переписке (KAN-152). Приходит в комнату переписки после коммита HTTP-запроса; клиент перечитывает список закреплённых по HTTP.",
    notes: [
      "Закреплять и откреплять может любой участник переписки с доступом к ней; закрепление доступно в открытых и закрытых каналах, личных и групповых переписках, но не в переписке с собой (`pins_not_supported`). Закрепляется только живое пользовательское или integration-сообщение; системное и удалённое отвечают `message_not_pinnable`.",
      "Событие получают все сокеты комнаты `chat:<conversationId>`, включая другие вкладки инициатора и другие инстансы через Redis-адаптер. Новый закреп берёт следующий `changeSeq` сообщения и `lastSeq` переписки в той же транзакции (как правка или реакция), поэтому `message:sync` вернёт это сообщение; данных о закрепе в `Message` нет, сам список закреплённых клиент перечитывает по HTTP.",
      "Повторное закрепление идемпотентно: `pinnedBy`, `pinnedAt` и `changeSeq` остаются прежними, событие рассылается ещё раз с тем же payload. Если закреп уже есть, лимит переписки не проверяется. Новый закреп сверх лимита 100 на переписку отвечает `message_pin_limit`.",
      "Список закреплённых и их порядок (`pinnedAt` по убыванию, затем `messageId` по убыванию; только живые сообщения) клиент получает по HTTP (`GET /api/conversations/:id/pins`) при открытии переписки, переподключении и по этому событию. Событие лишь сигнал перечитать список.",
      "При мягком удалении закреплённого сообщения закреп снимается и приходит `message:unpinned` (после `message:updated` с tombstone).",
    ],
    payload: {
      schema: MessagePinnedPayloadSchema,
      typeName: "MessagePinnedPayload",
      fields: {
        conversationId: "Id переписки.",
        messageId: "Id закреплённого сообщения, десятичная строка.",
        pinnedBy: "Id пользователя, который закрепил сообщение.",
        pinnedAt: "Время закрепления, ISO 8601.",
      },
    },
  },
  "message:unpinned": {
    summary:
      "Сообщение откреплено в переписке (KAN-152), в том числе автоматически при мягком удалении. Приходит в комнату переписки после коммита.",
    notes: [
      "Событие получают все сокеты комнаты `chat:<conversationId>`, включая другие вкладки инициатора и другие инстансы через Redis-адаптер. Реальное открепление берёт следующий `changeSeq` сообщения и `lastSeq` переписки в той же транзакции, поэтому `message:sync` вернёт это сообщение; данных о закрепе в `Message` нет, список клиент перечитывает по HTTP.",
      "Повторное открепление отсутствующего закрепа идемпотентно: `changeSeq` не меняется, HTTP возвращает текущее сообщение, событие рассылается ещё раз с тем же payload.",
      "При мягком удалении закреплённого сообщения `message:unpinned` приходит после `message:updated` с tombstone; повторное удаление уже удалённого сообщения новое событие открепления не шлёт.",
      "Список закреплённых клиент перечитывает по HTTP (`GET /api/conversations/:id/pins`) при открытии переписки, переподключении и по этому событию; порядок — `pinnedAt` по убыванию, затем `messageId` по убыванию.",
    ],
    payload: {
      schema: MessageUnpinnedPayloadSchema,
      typeName: "MessageUnpinnedPayload",
      fields: {
        conversationId: "Id переписки.",
        messageId: "Id откреплённого сообщения, десятичная строка.",
      },
    },
  },
  "typing:changed": {
    summary:
      "Пользователь печатает или перестал печатать в переписке или в одной из её веток.",
    notes: [
      "Приходит сокетам комнаты `chat:<conversationId>`, кроме сокета, отправившего `typing:set`; другие вкладки этого же пользователя его тоже получают.",
      "`parentId` повторяет значение из `typing:set`: `null` — основная лента переписки, id корневого сообщения — эта ветка. Отдельной комнаты ветки нет, поэтому клиент показывает индикатор в основной ленте только для `parentId: null`, а в открытой ветке — только для её корня.",
      "Другие вкладки автора тоже получают событие с его `userId`: клиент должен пропускать события, где `userId` совпадает с текущим пользователем, иначе покажет «вы печатаете».",
      "`typing:set` отправляется без ack: отправивший сокет не получает ни ответа на событие, ни `typing:changed`.",
      "Событие эфемерное: не сохраняется в БД, не меняет `seq`/`changeSeq` и не приходит в `message:sync`; после переподключения не восстанавливается.",
      "Повторная или задержанная доставка не критична: клиент сбрасывает индикатор по локальному таймауту.",
    ],
    payload: {
      schema: TypingChangedPayloadSchema,
      typeName: "TypingChangedPayload",
      fields: {
        conversationId: "Id переписки.",
        userId: "Id пользователя, который печатает.",
        isTyping: "`true` — печатает, `false` — перестал печатать.",
        parentId:
          "`null` — печатает в основной ленте переписки; id корневого сообщения (строка с числом) — печатает в этой ветке.",
      },
    },
  },
  "conversation:read_updated": {
    summary:
      "Состояние прочитанного переписки у адресата изменилось (KAN-150). Событие получают все соединения адресата на всех инстансах.",
    notes: [
      "Отправляется только в комнату `user:<userId>` после коммита `PATCH /api/conversations/:id/read`, если `lastReadSeq` адресата действительно вырос. Другие участники переписки события не получают.",
      "Payload — та же форма, что возвращает `PATCH /api/conversations/:id/read` и поля переписки в HTTP-ответах: `lastReadSeq`, `unreadCount`, `mentionCount`, `firstUnreadSeq`.",
      "Непрочитанные — корневые (`parentId: null`) неудалённые сообщения `kind: user` и `kind: integration` с `seq > lastReadSeq`, кроме собственных сообщений пользователя; системные сообщения и ответы в ветках не учитываются. `mentionCount` считает непрочитанные сообщения, в которых упомянут пользователь; собственные сообщения и упоминания в них не считаются.",
      "`firstUnreadSeq` — минимальный `seq` среди непрочитанных сообщений по тем же правилам или `null`, если непрочитанных нет (он же признак наличия непрочитанного).",
      "Событие — сигнал перечитать состояние переписки по HTTP (`GET` списка или карточки либо `PATCH`): порядок доставки событий с разных инстансов не гарантирован, а `lastReadSeq` не отличает два снимка счётчиков с одинаковой отметкой (сообщение могло прийти между чтениями). Payload содержит состояние на момент чтения после коммита, но не заменяет более новый HTTP-ответ; после переподключения перечитывайте список на случай пропущенного события.",
      "Если отметка прочитанного не изменила `lastReadSeq` (повтор того же значения или меньшее значение), событие не отправляется; HTTP-ответ всё равно возвращает актуальное состояние.",
      "Состояние в payload читается после коммита: сообщение, пришедшее в этот момент, уже может увеличить `unreadCount`, а `lastReadSeq` остаётся значением изменённой отметки.",
    ],
    payload: {
      schema: ConversationReadStateSchema,
      typeName: "ConversationReadState",
      fields: {
        conversationId: "Id переписки.",
        lastReadSeq:
          "Новый high-water mark прочитанного у пользователя (десятичная строка bigint).",
        unreadCount:
          "Число непрочитанных корневых пользовательских и integration-сообщений (не своих, неудалённых).",
        mentionCount:
          "Число непрочитанных сообщений, в которых упомянут текущий пользователь.",
        firstUnreadSeq:
          "Минимальный `seq` среди непрочитанных сообщений или `null`, если их нет.",
      },
    },
  },
  "thread:state_updated": {
    summary:
      "Состояние ветки у пользователя изменилось (KAN-158): подписка, отписка, отметка прочтения или изменение числа непрочитанных ответов. Событие получают все соединения пользователя на всех инстансах.",
    notes: [
      "Отправляется только в комнату `user:<userId>` после коммита: при `PUT`/`DELETE .../thread/subscription`, `PATCH .../thread/read` и когда у подписчика меняется `unreadCount` из-за нового или мягко удалённого чужого ответа. Другие участники ветки события не получают; отдельной комнаты ветки нет.",
      "Payload — та же форма, что возвращают HTTP-эндпоинты ветки, плюс `conversationId` и `rootMessageId`. `lastReadSeq: null` и `unreadCount: 0` при `subscribed: false`.",
      "Непрочитанные ветки считают живые ответы (`parentId = rootMessageId`) чужого автора с `seq > lastReadSeq` только при наличии подписки; ответы в ветках не входят в `unreadCount`, `mentionCount` и `firstUnreadSeq` переписки.",
      "Событие — сигнал обновить состояние ветки; порядок доставки с разных инстансов и вкладок не гарантирован, поэтому не считайте последний payload окончательным состоянием: при сомнении в порядке перечитайте корень через HTTP-историю переписки (`GET /api/conversations/:id/messages`). `PUT`/`DELETE .../thread/subscription` для проверки не подходят — они меняют состояние. После переподключения обязательно перечитывайте HTTP-историю переписки, чтобы восстановить `Message.threadSubscribed` и `Message.threadUnreadCount`: `message:sync` выбирает сообщения по `changeSeq` и может не вернуть корень, у которого изменилась только подписка (например, отписка с другой вкладки).",
      "Снимок `threadSubscribed` и `threadUnreadCount` в `message:new`/`message:updated` корня не упорядочен по его `changeSeq`; актуальное состояние подписки восстанавливайте по `thread:state_updated` или перечитывайте HTTP-историю переписки. Новый ответ дополнительно приходит в `message:new` с `parentId`.",
    ],
    payload: {
      schema: ThreadStateUpdatedPayloadSchema,
      typeName: "ThreadStateUpdatedPayload",
      fields: {
        conversationId: "Id переписки.",
        rootMessageId: "Id корневого сообщения ветки, десятичная строка.",
        subscribed: "Подписан ли пользователь на ветку.",
        lastReadSeq:
          "High-water mark прочитанного в ветке (десятичная строка bigint) или `null` без подписки.",
        unreadCount:
          "Число непрочитанных чужих живых ответов в ветке; `0` без подписки.",
      },
    },
  },
  "notification:changed": {
    summary:
      "Уведомление адресата создано, прочитано или удалено (приглашение, упоминание или ответ в подписанной ветке). Событие получают все соединения адресата.",
    notes: [
      "Событие отправляется после фиксации изменения в БД. Перечитайте уведомления и входящие приглашения по HTTP также после подключения и переподключения.",
      "`type` совпадает с `type` уведомления в `GET /api/notifications`: `workspace_invitation` содержит `invitationId`, `mention` и `thread_reply` — `conversationId`, `messageId` и `rootMessageId` для перехода к сообщению или ветке. Уведомление не даёт доступа к переписке: откроется она только при действующем доступе пользователя.",
      "`thread_reply` создаётся подписчикам ветки при отправке ответа (кроме автора и тех, кто получает `mention` за это же сообщение). `mention` создаётся и без подписки; `rootMessageId` у него `null` для сообщения основной ленты и id корня для ответа.",
      "Событие приходит и когда упоминание удалено правкой сообщения, а также когда `mention` или `thread_reply` удалены мягким удалением сообщения (`kind: removed`): уберите уведомление из локального списка по `notificationId`. Получателю, потерявшему доступ к переписке, событие `removed` не отправляется.",
      "У события `workspace_invitation` поле `notificationId` может быть `null`, если у приглашения не было строки уведомления (email получателя подтверждён уже после создания приглашения): событие всё равно обновляет список входящих приглашений.",
    ],
    payload: {
      schema: NotificationChangedSchema,
      typeName: "NotificationChanged",
      fields: {
        kind: "Создано (`created`), прочитано (`read`) или удалено (`removed`).",
        type: "Тип уведомления: `workspace_invitation`, `mention` или `thread_reply`.",
        notificationId:
          "Id созданного, прочитанного или удалённого уведомления.",
        invitationId:
          "UUID входящего приглашения (вариант `type: workspace_invitation`).",
        conversationId:
          "Id переписки (варианты `type: mention` и `thread_reply`).",
        messageId:
          "Id сообщения с упоминанием или ответа в ветке, десятичная строка (варианты `type: mention` и `thread_reply`).",
        rootMessageId:
          "Id корня ветки, десятичная строка (варианты `mention` и `thread_reply`); у `mention` может быть `null` для сообщения основной ленты.",
      },
      variantFields: {
        workspace_invitation: {
          notificationId:
            "Id созданного, прочитанного или удалённого уведомления; `null`, если приглашение было создано без строки уведомления.",
        },
      },
    },
  },
  "task:created": {
    summary:
      "В проекте создана задача. Отправляется в комнату `project:<projectId>` после коммита HTTP-запроса.",
    notes: [
      "Новая задача без `statusId` попадает в конец первой колонки проекта; с `statusId` — в конец указанной колонки.",
      "Все подключения участников проекта получают событие, включая вкладки автора; автору не нужен отдельный ответ, кроме HTTP-ответа.",
    ],
    payload: {
      schema: TaskCardSchema,
      typeName: "TaskCard",
      fields: {
        id: "Id задачи.",
        key: "Ключ задачи `<project.key>-<number>`.",
        number: "Номер задачи в проекте.",
        projectId: "Id проекта.",
        title: "Заголовок.",
        status: "Статус (колонка) задачи `{ id, name }` на момент события.",
        priority: "Приоритет: `low`, `medium`, `high` или `urgent`.",
        dueDate: "Срок `YYYY-MM-DD` или `null`.",
        position:
          "Позиция в колонке, десятичная строка `bigint`; сортировка колонки — по `(position, id)`.",
        assignee: "Исполнитель `{ id, name }` или `null`.",
        author: "Автор `{ id, name }`.",
        source: "Источник `{ conversationId, messageId }` или `null`.",
        blockedReason:
          "Причина блокировки (1–200 символов) или `null`, если задача не заблокирована.",
        archivedAt:
          "Время архивирования (ISO 8601) или `null` для активной задачи.",
        createdAt: "Время создания, ISO 8601.",
        updatedAt: "Время последнего изменения, ISO 8601.",
      },
    },
  },
  "task:updated": {
    summary:
      "Задача изменена через HTTP: поля, статус, исполнитель, срок, приоритет или блокировка. Отправляется в `project:<projectId>` после коммита.",
    notes: [
      "Смена статуса через HTTP-редактирование переносит задачу в конец целевой колонки; это отражается в `status` и `position`.",
      "При автоматическом снятии исполнителя у исключённого из проекта или пространства задача приходит отдельным `task:updated` с `assignee: null`.",
      "No-op изменение (значения не поменялись) события не отправляет.",
    ],
    payload: {
      schema: TaskCardSchema,
      typeName: "TaskCard",
      fields: {
        id: "Id задачи.",
        key: "Ключ задачи `<project.key>-<number>`.",
        number: "Номер задачи в проекте.",
        projectId: "Id проекта.",
        title: "Заголовок.",
        status: "Статус (колонка) задачи `{ id, name }`.",
        priority: "Приоритет: `low`, `medium`, `high` или `urgent`.",
        dueDate: "Срок `YYYY-MM-DD` или `null`.",
        position:
          "Позиция в колонке, десятичная строка `bigint`; сортировка колонки — по `(position, id)`.",
        assignee: "Исполнитель `{ id, name }` или `null`.",
        author: "Автор `{ id, name }`.",
        source: "Источник `{ conversationId, messageId }` или `null`.",
        blockedReason:
          "Причина блокировки (1–200 символов) или `null`, если задача не заблокирована.",
        archivedAt:
          "Время архивирования (ISO 8601) или `null` для активной задачи.",
        createdAt: "Время создания, ISO 8601.",
        updatedAt: "Время последнего изменения, ISO 8601.",
      },
    },
  },
  "task:archived": {
    summary:
      "Задача архивирована (только Project Admin). Отправляется в `project:<projectId>` после коммита.",
    notes: [
      "Архивная задача скрывается с доски и из активных списков, но остаётся в `GET /tasks?archived=true`; её статус и позиция сохраняются.",
      "Повторное архивирование уже архивной задачи — no-op без истории и без события.",
    ],
    payload: {
      schema: TaskCardSchema,
      typeName: "TaskCard",
      fields: {
        id: "Id задачи.",
        key: "Ключ задачи `<project.key>-<number>`.",
        number: "Номер задачи в проекте.",
        projectId: "Id проекта.",
        title: "Заголовок.",
        status: "Статус (колонка) задачи `{ id, name }`.",
        priority: "Приоритет: `low`, `medium`, `high` или `urgent`.",
        dueDate: "Срок `YYYY-MM-DD` или `null`.",
        position: "Позиция в колонке, десятичная строка `bigint`.",
        assignee: "Исполнитель `{ id, name }` или `null`.",
        author: "Автор `{ id, name }`.",
        source: "Источник `{ conversationId, messageId }` или `null`.",
        blockedReason: "Причина блокировки или `null`.",
        archivedAt: "Время архивирования (ISO 8601).",
        createdAt: "Время создания, ISO 8601.",
        updatedAt: "Время изменения, ISO 8601.",
      },
    },
  },
  "task:restored": {
    summary:
      "Архивная задача восстановлена (только Project Admin) и возвращена в конец своей колонки. Отправляется в `project:<projectId>` после коммита.",
    notes: [
      "Позиция в событии уже новая — в конце колонки; статус, чеклист, история и источник сохранены.",
      "Восстановление уже активной задачи — no-op без истории и без события.",
    ],
    payload: {
      schema: TaskCardSchema,
      typeName: "TaskCard",
      fields: {
        id: "Id задачи.",
        key: "Ключ задачи `<project.key>-<number>`.",
        number: "Номер задачи в проекте.",
        projectId: "Id проекта.",
        title: "Заголовок.",
        status: "Статус (колонка) задачи `{ id, name }`.",
        priority: "Приоритет: `low`, `medium`, `high` или `urgent`.",
        dueDate: "Срок `YYYY-MM-DD` или `null`.",
        position: "Новая позиция в конце колонки, десятичная строка `bigint`.",
        assignee: "Исполнитель `{ id, name }` или `null`.",
        author: "Автор `{ id, name }`.",
        source: "Источник `{ conversationId, messageId }` или `null`.",
        blockedReason: "Причина блокировки или `null`.",
        archivedAt: "Всегда `null` после восстановления.",
        createdAt: "Время создания, ISO 8601.",
        updatedAt: "Время восстановления, ISO 8601.",
      },
    },
  },
  "task:deleted": {
    summary:
      "Задача удалена навсегда (только Project Admin). Отправляется в `project:<projectId>` после коммита.",
    notes: [
      "Удалённая задача исчезает с доски и из списков; чеклист и история удалены каскадом.",
    ],
    payload: {
      schema: TaskDeletedPayloadSchema,
      typeName: "TaskDeletedPayload",
      fields: {
        taskId: "Id удалённой задачи.",
      },
    },
  },
  "task:moved": {
    summary:
      "Задача перемещена на доске (другая колонка или порядок внутри колонки). Отправляется в `project:<projectId>` после коммита.",
    notes: [
      "`positions` непустой только при перебалансировке целевой колонки: тогда он содержит все её активные карточки, включая перемещённую, в новом порядке. Без перебалансировки — `[]`.",
      "Перемещение в текущую же позицию — no-op: HTTP отвечает `200` без истории, без перебалансировки и без события.",
      "Исходная колонка не перебалансируется.",
    ],
    payload: {
      schema: TaskMoveResultSchema,
      typeName: "TaskMoveResult",
      fields: {
        task: "Перемещённая задача (полный `TaskCard`).",
        positions:
          "Новые позиции всех активных карточек целевой колонки при перебалансировке; иначе `[]`.",
      },
    },
  },
  "board:columns_updated": {
    summary:
      "Колонки проекта созданы, переименованы, переупорядочены или удалена колонка. Событие приходит в `project:<projectId>` после коммита с полным упорядоченным списком колонок.",
    notes: [
      "Массив упорядочен по `(position, id)` и содержит все колонки проекта, включая пустые.",
      "Изменения колонок доступны только Project Admin; событие получают все участники проекта.",
    ],
    payload: {
      schema: z.array(BoardColumnSchema),
      typeName: "BoardColumn[]",
      fields: {
        id: "Id колонки (статуса).",
        name: "Название колонки.",
        position:
          "Позиция колонки в порядке доски, десятичная строка `bigint`.",
      },
    },
  },
  "github:pull_requests_updated": {
    summary:
      "Связи задач с PR или данные связанных PR изменились. Отправляется в `project:<projectId>` после коммита.",
    notes: [
      "Событие не содержит деталей PR: ни названия, ни автора, ни проверок, ни ссылки. По нему фронтенд перезапрашивает `GET /api/workspaces/{id}/projects/{projectId}/tasks/{taskId}/pull-requests`, где доступ к приватному репозиторию проверяется для текущего пользователя.",
      "Автоматические переходы статуса задачи приходят отдельным существующим событием `task:updated`.",
    ],
    payload: {
      schema: GithubPullRequestsUpdatedPayloadSchema,
      typeName: "GithubPullRequestsUpdatedPayload",
      fields: {
        taskIds:
          "Id задач, у которых изменились связанные PR; непустой массив. Порядок не задан.",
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
