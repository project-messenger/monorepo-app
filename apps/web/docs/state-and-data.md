# Состояние и данные

[← к README](../README.md)

ТЗ прямо требует разделять **состояние интерфейса**, **данные с сервера** и **состояние WebSocket-соединения**.
Самая частая ошибка — складывать всё в один store. Ниже — куда что класть.

## Шпаргалка

| Что храним                                          | Где                           | Пример                                                  |
| --------------------------------------------------- | ----------------------------- | ------------------------------------------------------- |
| Данные с бэкенда                                    | **TanStack Query**            | сообщения, каналы, задачи, профиль, текущая сессия      |
| Состояние интерфейса, нужное нескольким компонентам | **Zustand**                   | открытый тред, свёрнутый сайдбар, черновики сообщений   |
| Состояние WebSocket                                 | **Zustand** (отдельный store) | `offline` / `connecting` / `connected` / `reconnecting` |
| То, чем хочется поделиться ссылкой                  | **URL через nuqs**            | фильтры поиска и доски, открытая задача `?task=MSG-42`  |
| Значения полей формы                                | **react-hook-form**           | поля входа, создания задачи                             |
| Локальное состояние одного компонента               | **`useState`**                | открыт ли выпадающий список, показан ли пароль          |

Если сомневаетесь, задайте себе вопросы по порядку:

1. Это пришло с сервера? → TanStack Query. **Никогда не копируйте серверные данные в Zustand** — получите два
   источника правды, и они разойдутся.
2. Это должно пережить перезагрузку страницы или открываться по ссылке? → URL (nuqs).
3. Это поле формы? → react-hook-form.
4. Это нужно только одному компоненту? → `useState`.
5. Иначе → Zustand.

## TanStack Query — данные с сервера

TanStack Query — это **кэш**. Компонент не «загружает данные», а говорит «мне нужны данные с таким ключом»;
библиотека сама решает, взять их из кэша или сходить на сервер, и обновляет все компоненты с этим ключом.

- `queryKey` — адрес данных в кэше. Сгенерированные хуки задают его сами (`getAuthControllerMeQueryKey()`), по нему
  кэш обновляют из других мест (`queryClient.setQueryData(sessionQueryKey, null)` при выходе — см.
  `features/auth/model/use-logout.ts`).
- Изменения на сервере — через `useMutation`. Для чата и доски используйте **оптимистичные обновления**:
  сразу показываем результат, при ошибке откатываем и показываем тост с «Повторить» (требование ТЗ).
- Хуки для запросов к бэкенду **генерирует Orval** — `fetch` руками не пишем. Как ими пользоваться — ниже.

## Запросы к бэкенду: хуки Orval

Бэкенд описывает каждый эндпоинт в Swagger (`http://localhost:3001/api/docs`), Orval делает из этого описания
zod-схемы моделей и готовые хуки TanStack Query. Хуки и типы импортируйте из `@/shared/api`
(значения моделей — см. «[Модели: zod-схемы](#модели-zod-схемы)»).

По умолчанию `API_URL` — `http://localhost:3000`: Next.js проксирует `/api/*` на общий dev-стенд,
а браузер хранит сессионную cookie на localhost. Локальный API включается через `API_PROXY_TARGET` —
[настройка режимов](../README.md#переменные-окружения). Мутатор и хуки Orval одинаковы в обоих режимах.

### Как найти хук по Swagger

Имя хука — `use` + `operationId` эндпоинта без подчёркивания. `operationId` видно в Swagger у каждого эндпоинта,
он собирается из имени контроллера и метода на бэкенде:

| Swagger                                               | Хук                         | Что это                 |
| ----------------------------------------------------- | --------------------------- | ----------------------- |
| `GET /api/health` · `HealthController_check`          | `useHealthControllerCheck`  | query: читает данные    |
| `GET /api/auth/me` · `AuthController_me`              | `useAuthControllerMe`       | query                   |
| `POST /api/auth/register` · `AuthController_register` | `useAuthControllerRegister` | mutation: меняет что-то |
| `POST /api/auth/login` · `AuthController_login`       | `useAuthControllerLogin`    | mutation                |
| `POST /api/auth/logout` · `AuthController_logout`     | `useAuthControllerLogout`   | mutation                |

`GET` даёт query-хук, `POST`/`PATCH`/`PUT`/`DELETE` — mutation-хук. Типы тел из раздела Schemas в Swagger
лежат там же: `User`, `LoginRequest`, `ErrorResponse`… Код — в `src/shared/api/generated/<тег>/` (тег — группа
эндпоинтов в Swagger), руками его не правим.

### Чтение: query

```tsx
const { data, error, isPending } = useHealthControllerCheck();
// data — само тело ответа (тип HealthStatus), без обёртки
```

Запрос уходит сам при первом рендере, результат кэшируется: десять компонентов с этим хуком — один запрос.

### Изменение: mutation

```tsx
const login = useAuthControllerLogin();

login.mutate(
  { data: { email, password } }, // тело запроса всегда в поле data
  {
    onSuccess: (user) => {
      /* user — тип User */
    },
    onError: (error) => {
      /* см. «Ошибки» */
    },
  },
);
// login.isPending — запрос идёт (крутилка на кнопке)
```

### После мутации: обновить кэш

Сервер поменял данные — query-хуки, которые их показывают, надо перечитать. Для этого у каждого query-хука `useX`
Orval генерирует функцию ключа `getXQueryKey()`: её передают в `invalidateQueries`, и TanStack Query заново запросит
данные у всех компонентов с этим ключом. Если у эндпоинта есть параметры пути, ключ их тоже принимает:
`GET /api/health` → `getHealthControllerCheckQueryKey()`, эндпоинт с `:id` → `get…QueryKey(id)`.

```ts
const queryClient = useQueryClient();

useXControllerCreate({
  mutation: {
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: getXControllerListQueryKey() }),
  },
});
```

- Импорт хуков и ключей — из `@/shared/api`. Мутацию с обновлением кэша оформляют хуком в `features/*/model`,
  как `features/auth/model/use-logout.ts`.
- Исключение — сессия: у `useSession` свой ключ `sessionQueryKey`, а не `getAuthControllerMeQueryKey()` (почему — в
  комментарии в `src/shared/api/use-session.ts`). После входа пользователя записывает общий хелпер `storeSessionUser`
  из `@/features/auth` (`features/auth/model/store-session-user.ts`): отменяет запрос сессии и активные приватные
  запросы, удаляет приватные query и только затем кладёт `user` в `sessionQueryKey` — одинаково для логина,
  подтверждения почты и входа/регистрации по приглашению. Публичные query с `meta.visibility === "public"`
  (например, preview приглашения) сохраняются и не запрашиваются повторно. Выход — только через `useLogout()` из
  `@/features/auth`: общий `clearSession` стирает приватный кэш и записывает в сессию `null`.

### Ошибки

Все хуки ходят через `apiFetch` (`src/shared/api/http.ts`). Он подставляет адрес бэкенда и cookie сессии, а на
ответ не 2xx бросает `ApiError`: `error.status` — HTTP-код, `error.body` — тело ответа по Swagger (у входа
`ErrorResponse` с `errorCode`, у 400 — ещё и `errors` по полям формы). Но тело может быть и не по Swagger: текст
(например, 502 от прокси, когда бэкенд лежит) или пусто — поэтому в типе `error.body` есть `string | undefined`.
Нет сети — придёт обычная ошибка `fetch`, не `ApiError`. Порядок проверок: `instanceof`, затем
`typeof error.body === "object"`, затем поля:

```ts
import { ApiError } from "@/shared/api";

if (error instanceof ApiError && typeof error.body === "object") {
  if ("errors" in error.body) {
    // error.body.errors — [{ path: "email", message: "…" }]: подсветить поля формы
  } else if (error.body.errorCode === "invalid_credentials") {
    // «Неверный email или пароль»
  }
}
// всё остальное — общий тост «Что-то пошло не так»
```

### Сессия

Кто вошёл — `useSession()` из `@/shared/api`: `User` или `null`, если не вошёл (бэкенд ответил 401). Не используйте
для этого `useAuthControllerMe` напрямую: у него 401 — ошибка. Выход — `useLogout()` из `@/features/auth`: он ещё
и чистит кэш прошлого пользователя. Обычный выход только сбрасывает сессию с признаком явного выхода, а текущий
protected guard или эффект обзора один раз уводит на чистый `/login` без `returnTo`. Переход с явным `redirectTo`
(публичное приглашение) по-прежнему выполняет сам `useLogout`; перед ним завершается очистка сессии.

- **`AuthProvider`** (`features/auth/ui/auth-provider.tsx`) монтируется в `root-layout` один раз, внутри
  `QueryProvider`, и вызывает `useSession()` один раз на загрузке приложения — остальные видят сессию из
  контекста и не делают лишних запросов. Consumers читают её через `useAuth()`: вне провайдера он бросает
  ошибку разработчика, а не возвращает «нет сессии».
- **`AuthGuard`** (`features/auth/ui/auth-guard.tsx`) ограждает страницы по режиму. `protected` — только для
  вошедших: без сессии guard уводит на `/login`; адрес решает `loginRedirectTarget` из
  `features/auth/model/logout-redirect.ts` — после явного выхода (`useLogout` вызывает
  `markLogoutRedirect(queryClient)`) это чистый `/login` без `returnTo`, иначе
  `/login?returnTo=<текущий путь с query-параметрами>`. Признак живёт в текущем `QueryClient`, читается без
  одноразового сброса и удаляется общей очисткой при следующем входе. Возврат на `/login` и `/register`
  отбрасывается, чтобы не было петли. Используется в `CreateWorkspaceLayout` и `WorkspaceLayout`.
  `guest` — только для невошедших: с сессией по списку пространств уходит на страницу участников первого,
  если пространств нет — на экран создания `/create-workspace`, а если запрос списка упал — на `/overview`
  (используется в `AuthLayout`). Пока сессия проверяется, children не рендерятся; на ошибке проверки
  показывается кнопка повтора (`refetch`). Флаг выполненного перенаправления сбрасывается при изменении состояния сессии,
  когда guard снова разрешает отображение страницы. Это позволяет повторно
  перенаправлять пользователя при последующих входах и выходах из аккаунта.
- **Лендинг `/` намеренно публичный**: он не обёрнут в `AuthGuard`.
- **Куда вести после входа** — решение принимает только `guest`-guard. Сначала он читает безопасный `returnTo`
  из URL `/login`; иначе использует `getAuthDestination` (`features/auth/model/auth-destination.ts`): первое
  пространство → `/<id>/members`, пространств нет → `/create-workspace`; если список не загрузился — `/overview`.
  `finish()` после логина и подтверждения почты лишь вызывает `storeSessionUser` и не делает собственный переход.
- **Принятие приглашения** в списке на `/overview` и в диалоге на `/create-workspace` сразу уводит в принятое
  пространство (`ROUTES.workspaceMembers(id)`); отклонение оставляет на месте, приглашение скрывается.

### Бэкенд поменял API

Бэкендер перегенерирует `openapi.json` и клиент в том же PR (`pnpm --filter api openapi && pnpm --filter web
generate-api`). Если у эндпоинта поменялся тип, `pnpm --filter web typecheck` покажет все места во фронтенде, которые
надо поправить, — их правят в том же PR.

### Модели: zod-схемы

Тела запросов и ответов Orval генерирует как zod-схемы — `src/shared/api/generated/model/<имя>.zod.ts`. В файле
три вещи: сама схема, константы ограничений из Swagger и типы.

```ts
export const registerRequestNameMin = 2; // ограничения из OpenAPI — константами
export const registerRequestEmailRegExp = new RegExp("…");

export const RegisterRequest = zod.object({ … }); // сама схема

export type RegisterRequest = zod.input<typeof RegisterRequest>;
export type RegisterRequestOutput = zod.output<typeof RegisterRequest>;
```

- **Типы** берите из `@/shared/api`: `import type { RegisterRequest } from "@/shared/api"`. Barrel реэкспортирует
  модели только как типы (`export type *`), поэтому сама схема и константы видны лишь по прямому пути:
  `import { RegisterRequest } from "@/shared/api/generated/model"`.
- **Проверки полей не переписывайте — берите их из контракта.** Схему формы (`features/*/model/schemas.ts`)
  собирайте через `extend` от сгенерированной модели, а лимиты и форматы подключайте `.pipe(Model.shape.<поле>)`:
  проверка остаётся одна — из `generated/model/*.zod.ts`. В схеме формы только то, чего в контракте нет: `trim`,
  проверка на пустоту, `confirm`.
- **`trim()` — до проверки контракта.** Бэкенд обрезает пробелы по краям у текстовых полей (имена, названия,
  email) и проверяет длину уже после `trim()`. В OpenAPI и сгенерированной zod-схеме `trim` не выражается, поэтому
  `min`/`max` там считаются по исходной строке. Сначала обрезайте пробелы и только потом передавайте значение в
  `.pipe(...)`: иначе, например, название группы из 100 букв с пробелами по краям сгенерированная схема отклонит,
  хотя API его примет. Для необязательного названия группы:
  `z.string().trim().optional().pipe(CreateGroupRequestSchema.shape.name)` (или
  `z.string().trim().nullable().pipe(...)` для переименования). `.optional()` нужен до `.pipe(...)`: без него
  `z.string()` отклонит отсутствующее имя, хотя API принимает создание группы без `name`. Не проверяйте длину до
  `trim()` и не переносите `trim()` после `.pipe(...)`.

```ts
import { z } from "zod";
import type { RegisterRequest } from "@/shared/api";
import { RegisterRequest as RegisterRequestSchema } from "@/shared/api/generated/model";

// Обрезаем пробелы и требуем непустое значение, дальше — проверки контракта.
const requiredText = (message: string) =>
  z.string().trim().min(1, { error: message });

const registerFields = RegisterRequestSchema.extend({
  name: requiredText("Введите имя").pipe(RegisterRequestSchema.shape.name),
  email: requiredText("Введите email").pipe(RegisterRequestSchema.shape.email),
  password: z
    .string()
    .min(1, { error: "Введите пароль" })
    .pipe(RegisterRequestSchema.shape.password),
  confirm: z.string().min(1, { error: "Повторите пароль" }),
});

// при `when` сверяем пароли, как только оба поля сами по себе валидны
const passwordPair = registerFields.pick({ password: true, confirm: true });

export const registerSchema = registerFields
  .refine((data) => data.password === data.confirm, {
    error: "Пароли не совпадают",
    path: ["confirm"],
    when: (payload) => passwordPair.safeParse(payload.value).success,
  })
  // confirm нужен только форме — на бэкенд уходит тело RegisterRequest.
  // Поля перечислены явно: новое поле формы не уйдёт в запрос по ошибке.
  .transform(({ name, email, password }): RegisterRequest => ({
    name,
    email,
    password,
  }));
```

Полный код — `features/auth/model/schemas.ts`. Схема логина также основана на контракте API
и не содержит дополнительных полей формы.

- **Тексты ошибок контракта задаёт резолвер, а не схема.** У проверки из контракта нет русского текста, а если
  писать его в схеме, придётся снова объявить `.min(...)` — то есть вернуть копию правила. Поэтому перевод живёт
  в `features/*/model/error-messages.ts`, а резолвер собирается там же, где схема: `features/*/model/schemas.ts`.
  В фиче `auth` экспортируются `loginResolver`, `registerResolver` и функция `createAuthResolver(mode)`,
  которая выбирает схему в зависимости от режима входа или регистрации.
  Хук `useAuthForm` (`features/auth/model/use-auth-form.ts`) подключает резолвер через `createAuthResolver(props.mode)`.
  Начальные значения формы определяет функция `getDefaultValues(mode)` из `features/auth/lib/get-default-values.ts`.
  Хук подключает их через `defaultValues: getDefaultValues(props.mode)`.
  Компонент `AuthForm` получает состояние и методы формы из `useAuthForm`.
  Настройка текстов ошибок остаётся в модели (`zodResolver(schema, { error: authErrorMessage })`).
  Функция `authErrorMessage` получает ошибку zod и возвращает текст,
  а числа берёт из неё же (`issue.minimum`, `issue.maximum`) — при смене контракта устаревать нечему.
  Незнакомые поля и проверки она не трогает: там работают сообщения из схемы.
- **Граница простая** — куда писать текст ошибки:

  | Что не так с полем                                                       | Где текст                 |
  | ------------------------------------------------------------------------ | ------------------------- |
  | лимит или формат из контракта (`too_small`, `too_big`, `invalid_format`) | `model/error-messages.ts` |
  | правило, которого в контракте нет: пустое поле, «пароли не совпадают»    | `model/schemas.ts`        |

  Проверку не переобъявляйте ради текста: сообщение в `error-messages.ts` — единственное место, где живёт
  формулировка для контрактной ошибки, и она общая для всех форм фичи.

- **Чего в контракте нет** и что остаётся во фронтенде: правила, которых нет в API («пароли
  совпадают»), лишнее для бэкенда поле `confirm` и преобразования вроде
  `trim`/`toLowerCase` — email бэкенд нормализует сам. Тексты ошибок контракта — в `error-messages.ts`,
  сообщения полей формы — в схеме. Лишние поля перед отправкой отбрасывайте `.transform` в схеме формы, как
  в примере выше, — тогда `onSubmit` получает ровно `RegisterRequest`.
- Как и раньше, ответы бэкенда во время работы не валидируем — см. «Проверка данных: zod».

### Тесты

Ответ бэкенда подменяет MSW (см. [Тестирование](./testing.md#msw--подмена-бэкенда)). Примеры —
`src/shared/api/use-session.test.tsx` и `src/shared/api/http.test.ts`.

## WebSocket (socket.io) — realtime

WebSocket-соединение реализовано для личных переписок. Справочник событий с payload, ack и кодами
ошибок — [`docs/websocket.md`](../../../docs/websocket.md).

```mermaid
flowchart LR
    BE["Бэкенд"] <-->|"События и ack"| Sock["socket.io-client<br/>одно соединение на вкладку"]
    Sock -- "setQueryData / invalidateQueries" --> Q["Кэш TanStack Query"]
    Sock -- "Статус соединения" --> Z["Zustand"]
    Q --> UI["Компоненты"]
    Z --> UI
```

- Единственный экземпляр Socket.IO-клиента находится в `src/shared/realtime`.
  Управление жизненным циклом соединения и синхронизацией — в `src/_app/api/realtime`.
- `RealtimeConnection` подключается внутри `AuthProvider` в `root-layout`
  и получает состояние сессии через `useAuth()`.
  Соединение устанавливается после авторизации и закрывается при завершении сессии.
  При отказе сервера выполняется повторная проверка сессии через HTTP.
- При истечении или смене сессии приватный кэш очищается с использованием общего
  критерия `isPrivateQuery` из `@/features/auth`. Публичные запросы сохраняются.
  Перенаправление с защищённых страниц выполняет `AuthGuard`, а не WebSocket.
- История сообщений и списки переписок хранятся в TanStack Query.
  Функции обновления кэша находятся в `src/entities/conversation/api`.
- Событие `message:new` и успешный ack `message:send` обновляют историю сообщений
  и список личных переписок. При обновлении истории учитываются выполняющиеся HTTP-запросы.
- На каждом `connect` выполняется `message:sync` для открытых переписок с загруженной историей,
  а списки личных переписок инвалидируются. При обнаружении пропуска изменений также
  выполняется синхронизация. Номера `seq` и `changeSeq` сравниваются через `BigInt`.
  - Ответы веток сохраняются в кэше истории для учёта их `changeSeq`
    при синхронизации. При формировании основной ленты личной переписки
    отображаются только сообщения с `parentId === null`.
    Обработка ответов и обновление сводки веток будут реализованы в рамках отдельной задачи.
- Транспортная функция `sendMessage` использует активное соединение и таймаут ack в 10 секунд.
  Успешное сохранение сообщения на сервере и обновление локальной истории — отдельные результаты.
- Для отправки и повторной попытки используется один и тот же `clientId`.
  Его создаёт вызывающий код через `crypto.randomUUID()`. Потеря ack или отмена ожидания
  не означает, что сообщение не сохранено на сервере.
- Имена событий, payload и ack типизированы через `@app/shared`.
- В `useConnectionStore` хранятся только состояния соединения: `offline`, `connecting`,
  `connected`, `reconnecting`. На экране личной переписки отображается уведомление о состоянии
  соединения, которое не связано со статусом присутствия собеседника.

### Известные ограничения

- Обновление истории через `setQueryData` может сбросить состояние временной HTTP-ошибки.
- Конкурентное обновление сессии через `useSession` и восстановление WebSocket-сессии
  требует дополнительной сквозной проверки, в том числе при смене пользователя
  в другой вкладке.
  - Событие `message:new` не содержит тип переписки. Если её идентификатор
    отсутствует в кэше списка личных переписок, выполняется актуализация списка.
    Это может приводить к дополнительным HTTP-запросам при получении сообщений
    из каналов и групповых переписок. Оптимизация требует согласованного
    изменения общего WebSocket-контракта и выходит за рамки KAN-111.

### Отправка сообщений в личных переписках

- Управление полем ввода реализовано в `useDirectMessageComposer`
  (`src/_pages/direct-messages/model/composer/use-direct-message-composer.ts`).
- Текст проверяется через `MessageTextSchema` из `@app/shared`.
  Enter отправляет сообщение, Shift+Enter добавляет перенос строки.
- Отправка доступна при валидном тексте, активном WebSocket-соединении
  и наличии права записи в переписку.
- На время ожидания ack поле ввода и кнопка отправки блокируются.
  Хранилище дополнительно защищает от двойной отправки.
- При результате `retry` или `cancelled` сохраняется исходный payload.
  Повторная отправка использует его без изменения текста и `clientId`.
- До подтверждения сохранения сообщения или отказа от повтора отправка
  нового сообщения заблокирована. Действие «Не повторять»
  удаляет неподтверждённую отправку и состояние ошибки из хранилища,
  сохраняя текущий черновик. Действие доступно без WebSocket-соединения
  и не удаляет сообщение, если оно уже сохранено на сервере.
- При восстановлении истории отправка считается подтверждённой, если найдено
  сообщение с совпадающими `clientId`, `userId` и `conversationId`.
- Обработка подтверждения в хуке не обновляет кэш истории повторно.
  Серверные данные обновляются существующей realtime-инфраструктурой.
- При ошибках `read_only` и `not_found` списки переписок актуализируются через HTTP.
  При `not_found` исходный payload сохраняется: потеря доступа не доказывает
  отсутствие ранее сохранённого сообщения.
- Если `otherUser.isMember` имеет значение `false`, история остаётся доступной,
  но отправка новых сообщений заблокирована.

## Zustand — состояние интерфейса

Store — это маленький модуль в сегменте `model` того слайса, которому он принадлежит
(`features/thread/model/thread-store.ts`), а не один глобальный store на всё приложение.

```ts
import { create } from "zustand";

type ThreadStore = {
  openThreadId: string | null;
  openThread: (id: string) => void;
  closeThread: () => void;
};

export const useThreadStore = create<ThreadStore>()((set) => ({
  openThreadId: null,
  openThread: (id) => set({ openThreadId: id }),
  closeThread: () => set({ openThreadId: null }),
}));
```

Читайте из store только нужное поле — `useThreadStore((s) => s.openThreadId)`, — иначе компонент будет
перерисовываться на любое изменение store.

### Черновики личных переписок

Черновики и неподтверждённые отправки хранятся в `useDirectMessageDraftStore`
(`src/entities/conversation/model/direct-message-draft-store.ts`).

- Черновики разделяются по идентификаторам пользователя и переписки.
- Для сохранения при обновлении страницы используется Zustand `persist`
  с `sessionStorage`. Черновики между вкладками не синхронизируются.
- Сохраняются идентификатор владельца, черновики и payload неподтверждённых
  сообщений. Состояние ожидания ack не сохраняется.
- Восстановление хранилища и проверка владельца выполняются в `AuthProvider`
  после получения данных сессии.
- При выходе из аккаунта, истечении сессии или смене пользователя
  черновики и неподтверждённые отправки очищаются.
- При подтверждении успешной отправки черновик удаляется, если пользователь
  не изменил его после предыдущей попытки.
- Zustand содержит только клиентское состояние. История сообщений
  и списки переписок по-прежнему хранятся в TanStack Query.

## nuqs — состояние в URL

```ts
import { parseAsString, useQueryState } from "nuqs";

const [assignee, setAssignee] = useQueryState("assignee", parseAsString);
// /board?assignee=me — фильтр переживает перезагрузку и открывается по ссылке
```

Адаптер `NuqsAdapter` уже подключён в корневом лейауте.

## Синхронизация вкладок

Каждая вкладка устанавливает собственное WebSocket-соединение. Отправляющий сокет получает
сохранённое сообщение через ack, остальные сокеты, включая другие вкладки отправителя, —
через `message:new`. Дополнительная синхронизация вкладок для сообщений не требуется.

ТЗ требует: прочитали уведомление в одной вкладке — счётчик обновился в другой; закрыли одну вкладку — пользователь
не стал офлайн, если открыта вторая. Для этого есть встроенный в браузер `BroadcastChannel` — библиотека не нужна.

## Проверка данных: zod

- Данные **от пользователя** проверяем схемой формы (`features/*/model/schemas.ts`).
- Данные **от бэкенда** типизирует Orval из `openapi.json` — модели теперь это zod-схемы
  ([Orval](./tooling.md#orval--клиент-api-из-swagger)). Что типы фронтенда совпадают со схемой бэкенда, проверяет
  CI ([docs/architecture.md](../../../docs/architecture.md#контракт-фронтенд--бэкенд)). Ответы бэкенда во время
  работы не проверяем — ни хуки Orval, ни свой код вроде `useSession`: схемы есть, но рантайм-валидацию ответов
  по-прежнему не делаем, а в монорепе типы и CI уже ловят расхождение (решено с фронтендом 2026-11-29).
- В `@app/shared` остаются только события WebSocket. Правила, нужные только интерфейсу (повтор пароля), — во фронтенде.
