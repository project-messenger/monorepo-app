import { expect, test } from "@playwright/test";

import { AUTH_VIEWPORTS } from "./viewports";

const user = { id: "user", name: "Анна Смирнова", email: "anna@example.com" };
const workspace = { id: "studio", name: "Studio", role: "member" };
const otherWorkspace = { id: "orbital", name: "Orbital", role: "admin" };

for (const [name, viewport] of Object.entries(AUTH_VIEWPORTS)) {
  test(`home with and without workspaces at ${name}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.clock.setFixedTime(new Date("2026-12-24T12:00:00"));
    let hasWorkspaces = false;
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({ json: user }),
    );
    await page.route("**/api/workspaces", (route) =>
      route.fulfill({ json: hasWorkspaces ? [workspace] : [] }),
    );

    for (const available of [false, true]) {
      hasWorkspaces = available;
      await page.goto("/home");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        "Добрый день, Анна Смирнова",
      );
      await expect(
        page.getByText("Четверг, 24 декабря · Все ваши проекты в одном месте"),
      ).toBeVisible();
      await expect(page.locator('[data-slot="metric-card-value"]')).toHaveText([
        "0",
        "0",
        "0",
      ]);
      for (const text of [
        "Мои задачи",
        "0 с близким сроком",
        "Запросов на проверку",
        "0 PR ожидают вашего ревью",
        "Новых упоминаний",
        "В 0 проектах",
        "Остальные виджеты в процессе разработки",
      ]) {
        await expect(page.getByText(text, { exact: true })).toBeVisible();
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(viewport.width);
      await page.screenshot({
        path: testInfo.outputPath(
          `home-${available ? "workspaces" : "empty"}.png`,
        ),
        fullPage: true,
      });
      if (viewport.width < 1024)
        await page.getByRole("button", { name: "Открыть меню" }).click();
      const navigation =
        viewport.width < 1024
          ? page.getByRole("dialog", { name: "Меню обзора" })
          : page.getByRole("complementary");
      const home = navigation.getByRole("link", { name: "Главная" });
      await expect(home).toBeVisible();
      await expect(home).toHaveAttribute("aria-current", "page");
      await expect(home).toHaveAttribute("href", "/home");
      if (available) {
        await navigation.getByRole("button", { name: "Пространства" }).click();
        await expect(
          page.getByRole("menuitem", { name: "Studio" }),
        ).toBeVisible();
      }
    }
  });
}

test("home remains available after selecting a workspace", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-24T12:00:00"));
  await page.setViewportSize(AUTH_VIEWPORTS.mobile);
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: user }));
  await page.route("**/api/workspaces", (route) =>
    route.fulfill({ json: [workspace, otherWorkspace] }),
  );
  await page.route(
    "**/api/workspaces/*/{members,projects,invitations,direct-messages}",
    (route) => route.fulfill({ json: [] }),
  );
  for (const availableWorkspace of [workspace, otherWorkspace]) {
    await page.route(`**/api/workspaces/${availableWorkspace.id}`, (route) =>
      route.fulfill({ json: availableWorkspace }),
    );
  }
  await page.goto("/studio/members");
  const menuButton = page.getByRole("button", { name: "Открыть меню" });
  await menuButton.click();
  await page.getByRole("button", { name: "Studio" }).click();
  await page.getByRole("menuitem", { name: "Orbital" }).click();
  await expect(page).toHaveURL(/\/orbital\/members$/);
  await menuButton.click();
  const home = page
    .getByRole("dialog", { name: "Меню пространства" })
    .getByRole("link", { name: "Главная" });
  await expect(home).toBeVisible();
  await expect(home).not.toHaveAttribute("aria-current", "page");
  await home.click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Добрый день, Анна Смирнова",
  );
});

test("home redirects an anonymous user to login", async ({ page }) => {
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401 }));
  await page.goto("/home");
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fhome$/);
  await expect(page.getByText("Добрый день", { exact: false })).toHaveCount(0);
});
