import { expect, test } from "@playwright/test";

import { AUTH_VIEWPORTS } from "./viewports";

const user = { id: "user", name: "Анна Смирнова", email: "anna@example.com" };
const workspace = { id: "studio", name: "Studio", role: "member" };
const invitation = {
  id: "invitation",
  workspace: { id: "studio", name: "Studio" },
  role: "member",
  createdAt: "2026-12-01T10:00:00Z",
};

for (const name of ["desktop", "mobile", "narrowMobile"] as const) {
  test(`overview states, themes and keyboard at ${name}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(AUTH_VIEWPORTS[name]);
    let mode: "empty" | "invitations" | "workspaces" | "error" = "empty";
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({ json: user }),
    );
    await page.route("**/api/workspaces", (route) =>
      route.fulfill({ json: mode === "workspaces" ? [workspace] : [] }),
    );
    await page.route("**/api/invitations", (route) =>
      mode === "error"
        ? route.fulfill({ status: 500 })
        : route.fulfill({ json: mode === "invitations" ? [invitation] : [] }),
    );

    for (const state of ["empty", "invitations", "workspaces"] as const) {
      mode = state;
      await page.goto("/overview");
      // Dev-оверлей Next.js может перекрывать профиль, скрываем его;
      // тестируем только приложение.
      await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        "Соберите команду в одном месте",
      );
      await expect(page.getByText("Загрузка приглашений…")).toHaveCount(0);
      for (const theme of ["light", "dark"]) {
        await page.evaluate(
          (value) =>
            document.documentElement.classList.toggle("dark", value === "dark"),
          theme,
        );
        await page.evaluate(() => document.fonts.ready);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(AUTH_VIEWPORTS[name].width);
        const mobile = name !== "desktop";
        if (mobile)
          await page.getByRole("button", { name: "Открыть меню" }).click();
        const navigation = mobile
          ? page.getByRole("dialog", { name: "Меню обзора" })
          : page.getByRole("complementary");
        await expect(navigation).toBeVisible();
        const logo = navigation.getByRole("link", { name: "синк /" });
        await logo.focus();
        await expect(logo).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(
          navigation.getByRole("link", { name: "Главная" }),
        ).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(
          navigation.getByRole("button", { name: "Пространства" }),
        ).toBeFocused();
        if (mobile) {
          await page.screenshot({
            path: testInfo.outputPath(`${state}-${theme}-menu.png`),
            animations: "disabled",
            fullPage: false,
          });
          await page.keyboard.press("Escape");
          await expect(page.getByRole("dialog")).toHaveCount(0);
        }
        await page.screenshot({
          path: testInfo.outputPath(`${state}-${theme}.png`),
          animations: "disabled",
          fullPage: true,
        });
      }
      if (state === "workspaces") {
        const mobile = name !== "desktop";
        if (mobile)
          await page.getByRole("button", { name: "Открыть меню" }).click();
        const navigation = mobile
          ? page.getByRole("dialog", { name: "Меню обзора" })
          : page.getByRole("complementary");
        await expect(navigation).toBeVisible();
        const switcher = navigation.getByRole("button", {
          name: "Пространства",
        });
        await switcher.click();
        const studio = page.getByRole("menuitem", { name: "Studio" });
        await expect(studio).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.getByRole("menu")).toHaveCount(0);
        await expect(switcher).toBeFocused();
        if (mobile) {
          // Escape closes the nested menu first, then the mobile sidebar.
          await expect(navigation).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(navigation).toHaveCount(0);
          const trigger = page.getByRole("button", { name: "Открыть меню" });
          await expect(trigger).toBeFocused();
          await trigger.click();
          await expect(navigation).toBeVisible();
          await switcher.click();
          await expect(
            page.getByRole("menuitem", { name: "Studio" }),
          ).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(page.getByRole("menu")).toHaveCount(0);
          await page.keyboard.press("Escape");
          await expect(navigation).toHaveCount(0);
          await expect(trigger).toBeFocused();
          await trigger.click();
        }
        await switcher.click();
        await studio.press("Enter");
        await expect(page).toHaveURL(/\/studio\/members$/);
      }
    }
    mode = "error";
    await page.goto("/overview");
    await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "Не удалось загрузить",
    );
    mode = "empty";
    await page
      .getByRole("button", { name: "Повторить загрузку приглашений" })
      .click();
    await expect(page.getByText(/Пока нет пространств/)).toBeVisible();
  });
}

test("accept, decline and logout use the API and refresh the overview", async ({
  page,
}) => {
  let pending = [
    invitation,
    {
      ...invitation,
      id: "second",
      workspace: { id: "orbital", name: "Orbital" },
    },
  ];
  let joined = false;
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: user }));
  await page.route("**/api/workspaces", (route) =>
    route.fulfill({ json: joined ? [workspace] : [] }),
  );
  // Страница участников принятого пространства запрашивает само пространство,
  // участников и приглашения — мокаем всё три запроса.
  await page.route("**/api/workspaces/studio", (route) =>
    route.fulfill({ json: workspace }),
  );
  await page.route("**/api/workspaces/studio/members", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route("**/api/workspaces/studio/invitations", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route("**/api/invitations", (route) =>
    route.fulfill({ json: pending }),
  );
  await page.route("**/api/invitations/invitation/accept", async (route) => {
    expect(route.request().method()).toBe("POST");
    joined = true;
    pending = pending.filter((item) => item.id !== "invitation");
    await route.fulfill({ json: workspace });
  });
  await page.route("**/api/invitations/second/decline", async (route) => {
    pending = pending.filter((item) => item.id !== "second");
    await route.fulfill({ status: 204 });
  });
  await page.route("**/api/auth/logout", (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.goto("/overview");
  await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
  await page
    .getByRole("button", { name: "Отклонить приглашение в Orbital" })
    .click();
  await expect(
    page.getByRole("button", { name: "Отклонить приглашение в Orbital" }),
  ).toHaveCount(0);
  // Принятие приглашения уводит в принятое пространство — как на схеме путей пользователя.
  await page
    .getByRole("button", { name: "Принять приглашение в Studio" })
    .click();
  await expect(page).toHaveURL(/\/studio\/members$/);
  await page.goto("/overview");
  await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
  await expect(
    page.getByRole("button", { name: "Принять приглашение в Studio" }),
  ).toHaveCount(0);
  await page.getByText(user.name, { exact: true }).click();
  await page.getByRole("menuitem", { name: "Выйти" }).click();
  // Явный выход ведёт на чистый /login без returnTo.
  await expect(page).toHaveURL(/\/login$/);
});

test("missing session redirects to login without fetching private lists", async ({
  page,
}) => {
  let privateRequests = 0;
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401 }));
  await page.route("**/api/workspaces", (route) => {
    privateRequests++;
    return route.fulfill({ json: [] });
  });
  await page.goto("/overview");
  // Сессии нет изначально, guard всегда добавляет текущий путь в returnTo.
  await expect(page).toHaveURL(/\/login\?returnTo=%2Foverview$/);
  expect(privateRequests).toBe(0);
});
