import { randomUUID } from "node:crypto";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

const MAILPIT_URL = (
  process.env.MAILPIT_URL ?? "https://95.182.102.76/mail"
).replace(/\/+$/, "");
const MAILPIT_USERNAME = process.env.MAILPIT_USERNAME ?? "";
const MAILPIT_PASSWORD = process.env.MAILPIT_PASSWORD ?? "";

const USER_NAME = "Евгений";
// Аккаунт одноразовый: пароль уникален на прогон вместе с email.
const RUN_ID = Date.now();
const TEST_PASSWORD = `Kan104-${RUN_ID}-pass!`;
const UNIQUE_EMAIL = `kan104-${RUN_ID}@example.test`;
const WORKSPACE_NAME = `KAN-104 e2e ${RUN_ID}`;
const MAILPIT_POLL_TIMEOUT_MS = 30_000;
const MAILPIT_POLL_INTERVAL_MS = 2_000;

type MailpitRecipient = { Address?: string };

type MailpitMessageSummary = {
  ID: string;
  Subject?: string;
  Snippet?: string;
  To?: MailpitRecipient[];
};

type MailpitMessageList = {
  messages?: MailpitMessageSummary[];
  items?: MailpitMessageSummary[];
};

type MailpitMessageDetails = {
  Text?: string;
  HTML?: string;
};

// Id пространства из теста создания — общий для сериного сценария.
let workspaceId = "";
// Сохранённое storage-состояние владельца пространства: удаляем его в
// afterAll, не полагаясь на состояние sharedPage (перелогин мог не сработать).
let ownerStorageState: Awaited<
  ReturnType<BrowserContext["storageState"]>
> | null = null;

function basicAuthHeader(): string {
  return `Basic ${Buffer.from(`${MAILPIT_USERNAME}:${MAILPIT_PASSWORD}`, "utf-8").toString("base64")}`;
}

async function fetchMailpitMessages(): Promise<MailpitMessageSummary[]> {
  const response = await fetch(`${MAILPIT_URL}/api/v1/messages?limit=50`, {
    headers: { Authorization: basicAuthHeader() },
  });
  if (!response.ok) {
    throw new Error(`Mailpit: GET /api/v1/messages ответил ${response.status}`);
  }
  const body = (await response.json()) as MailpitMessageList;
  return body.messages ?? body.items ?? [];
}

async function fetchMailpitMessageDetails(
  id: string,
): Promise<MailpitMessageDetails> {
  const response = await fetch(`${MAILPIT_URL}/api/v1/message/${id}`, {
    headers: { Authorization: basicAuthHeader() },
  });
  if (!response.ok) {
    throw new Error(
      `Mailpit: GET /api/v1/message/${id} ответил ${response.status}`,
    );
  }
  return (await response.json()) as MailpitMessageDetails;
}

function extractVerificationCode(text: string): string | null {
  return /\b\d{6}\b/.exec(text)?.[0] ?? null;
}

function messageMatchesEmail(
  message: MailpitMessageSummary,
  email: string,
): boolean {
  const recipients = (message.To ?? []).map(
    (recipient) => recipient.Address ?? "",
  );
  if (recipients.includes(email)) {
    return true;
  }
  return `${message.Subject ?? ""}\n${message.Snippet ?? ""}`.includes(email);
}

// Письмо с кодом может идти с задержкой: опрашиваем Mailpit до ~30 секунд.
async function waitForVerificationCode(email: string): Promise<string> {
  const deadline = Date.now() + MAILPIT_POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const messages = await fetchMailpitMessages();
    for (const message of messages) {
      if (!messageMatchesEmail(message, email)) {
        continue;
      }
      const fromSummary = extractVerificationCode(
        `${message.Subject ?? ""}\n${message.Snippet ?? ""}`,
      );
      if (fromSummary) {
        return fromSummary;
      }
      const details = await fetchMailpitMessageDetails(message.ID);
      const fromDetails = extractVerificationCode(
        `${details.Text ?? ""}\n${details.HTML ?? ""}`,
      );
      if (fromDetails) {
        return fromDetails;
      }
    }
    await new Promise((resolve) => {
      setTimeout(resolve, MAILPIT_POLL_INTERVAL_MS);
    });
  }
  throw new Error(
    `Письмо с кодом подтверждения для ${email} не пришло за ${
      MAILPIT_POLL_TIMEOUT_MS / 1000
    } с`,
  );
}

async function fillLoginForm(page: Page, email: string): Promise<void> {
  await page.getByLabel("Рабочая почта", { exact: true }).fill(email);
  await page.getByLabel("Пароль", { exact: true }).fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
}

async function loginViaUi(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await fillLoginForm(page, email);
}

async function logoutViaApi(page: Page): Promise<void> {
  const response = await page.request.post("/api/auth/logout");
  expect(response.ok(), "POST /api/auth/logout").toBe(true);
}

test.describe("auth guard e2e (KAN-104)", () => {
  test.describe.configure({ mode: "serial", timeout: 120_000 });
  test.skip(!MAILPIT_PASSWORD, "MAILPIT_PASSWORD is not set");

  // Один контекст и страница на весь сценарий: фикстура `page` свежая на каждый
  // тест, а тесты 3–6 продолжают сессию предыдущих.
  let sharedContext: BrowserContext;
  let sharedPage: Page;

  test.beforeAll(async ({ browser }) => {
    sharedContext = await browser.newContext({
      baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
    });
    sharedPage = await sharedContext.newPage();
  });

  test.afterAll(async ({ browser }) => {
    // Пространство удаляется по API в afterAll (DELETE /api/workspaces/:id — hard
    // delete, только владелец, а владелец — созданный тестом юзер). Аккаунт удалить
    // нельзя: DELETE-эндпоинта для пользователей в API нет, поэтому уникальный
    // kan104-<RUN_ID>@example.test остаётся на общем дев-стенде без коллизий.
    // Удаление идёт через отдельный контекст с сохранённым storage-состоянием
    // владельца — оно не зависит от состояния sharedPage (перелогин в тесте мог
    // не сработать, и тогда сессия sharedPage уже не владельца).
    if (workspaceId && ownerStorageState) {
      const cleanupContext = await browser.newContext({
        baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
        storageState: ownerStorageState,
      });
      try {
        const deleted = await cleanupContext.request.delete(
          `/api/workspaces/${workspaceId}`,
        );
        expect(deleted.status(), "DELETE /api/workspaces/:id").toBe(204);
      } finally {
        await cleanupContext.close();
      }
    }
    await sharedContext?.close();
  });

  test("неаутентифицированный пользователь уходит на /login", async () => {
    const page = sharedPage;
    const workspacePath = `/${randomUUID()}/members`;
    await page.goto("/create-workspace");
    await expect(page).toHaveURL(/\/login\?returnTo=/);
    expect(new URL(page.url()).searchParams.get("returnTo")).toBe(
      "/create-workspace",
    );
    await page.goto(workspacePath);
    await expect(page).toHaveURL(/\/login\?returnTo=/);
    expect(new URL(page.url()).searchParams.get("returnTo")).toBe(
      workspacePath,
    );
  });

  test("регистрация через UI с подтверждением кода из Mailpit", async () => {
    const page = sharedPage;
    await page.goto("/register");
    await page.getByLabel("Имя", { exact: true }).fill(USER_NAME);
    await page.getByLabel("Рабочая почта", { exact: true }).fill(UNIQUE_EMAIL);
    await page.getByLabel("Пароль", { exact: true }).fill(TEST_PASSWORD);
    await page
      .getByLabel("Повторите пароль", { exact: true })
      .fill(TEST_PASSWORD);
    await page
      .getByRole("button", { name: "Создать аккаунт", exact: true })
      .click();

    await expect(
      page.getByRole("heading", { level: 1, name: "Подтвердите почту" }),
    ).toBeVisible();
    const code = await waitForVerificationCode(UNIQUE_EMAIL);
    await page.getByLabel("Шестизначный код", { exact: true }).fill(code);
    await page
      .getByRole("button", { name: "Подтвердить почту", exact: true })
      .click();

    await expect(page).toHaveURL(/\/create-workspace$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Где будем работать?" }),
    ).toBeVisible();
  });

  test("сессия сохраняется после перезагрузки /create-workspace", async () => {
    const page = sharedPage;
    await page.reload();
    await expect(page).toHaveURL(/\/create-workspace$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Где будем работать?" }),
    ).toBeVisible();
  });

  test("выход через API и вход через UI ведут на /create-workspace", async () => {
    const page = sharedPage;
    await logoutViaApi(page);
    await loginViaUi(page, UNIQUE_EMAIL);
    await expect(page).toHaveURL(/\/create-workspace$/);
  });

  test("вход с ?returnTo= возвращает на исходную страницу", async () => {
    const page = sharedPage;
    // Guard сохраняет путь, с которого человека увели на вход.
    await logoutViaApi(page);
    await page.goto("/create-workspace");
    await expect(page).toHaveURL(/\/login\?returnTo=/);
    expect(new URL(page.url()).searchParams.get("returnTo")).toBe(
      "/create-workspace",
    );
    await fillLoginForm(page, UNIQUE_EMAIL);
    await expect(page).toHaveURL(/\/create-workspace$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Где будем работать?" }),
    ).toBeVisible();
  });

  test("пространство создаётся через форму с /create-workspace и сразу открывается страница участников", async () => {
    const page = sharedPage;
    await expect(page).toHaveURL(/\/create-workspace$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Где будем работать?" }),
    ).toBeVisible();

    await page
      .getByLabel("Название пространства", { exact: true })
      .fill(WORKSPACE_NAME);
    await page
      .getByRole("button", { name: "Создать пространство", exact: true })
      .click();

    await expect(page).toHaveURL(/\/[0-9a-f-]+\/members$/);
    const createdId = /\/([0-9a-f-]+)\/members/.exec(page.url())?.[1] ?? null;
    if (!createdId) {
      throw new Error(
        `Не удалось извлечь id пространства из URL ${page.url()}`,
      );
    }
    workspaceId = createdId;
    // Сессия принадлежит владельцу: сохраняем его storage-состояние для
    // удаления пространства в afterAll.
    ownerStorageState = await sharedContext.storageState();

    await expect(
      page.getByRole("heading", { level: 1, name: "Команда и доступ" }),
    ).toBeVisible();
  });

  test("вошедший на /login уходит в своё пространство (guest guard)", async () => {
    const page = sharedPage;
    await page.goto("/login");
    await expect(page).toHaveURL(new RegExp(`/${workspaceId}/members$`));
  });
});
