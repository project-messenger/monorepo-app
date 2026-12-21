import { expect, test } from "@playwright/test";

const first = "b1addc92-836d-4016-95d2-79692a9bfc4d";
const second = "14bc6dd1-346b-4c93-a600-e2b231a6e289";

test("the invitation toast can be deferred or opened from the overview", async ({
  page,
}) => {
  const invitations: {
    id: string;
    workspace: { id: string; name: string };
    role: string;
    createdAt: string;
  }[] = [];
  let readId: string | undefined;
  let notify: ((invitationId: string) => void) | undefined;

  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: { id: "user", name: "Анна", email: "anna@example.com" },
    }),
  );
  await page.route("**/api/workspaces", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/invitations", (route) =>
    route.fulfill({ json: invitations }),
  );
  await page.route("**/api/notifications", (route) =>
    route.fulfill({
      json: invitations.map(({ id, workspace, createdAt }) => ({
        id,
        type: "workspace_invitation",
        data: { invitationId: id, workspace },
        createdAt,
        readAt: id === readId ? createdAt : null,
      })),
    }),
  );
  await page.route("**/api/notifications/*/read", (route) => {
    readId = route.request().url().split("/").at(-2);
    return route.fulfill({
      json: { id: readId, readAt: "2026-12-21T18:00:00Z" },
    });
  });
  await page.routeWebSocket("**/socket.io/**", (socket) => {
    socket.send(
      '0{"sid":"engine","upgrades":[],"pingInterval":25000,"pingTimeout":20000}',
    );
    socket.onMessage((packet) => {
      if (packet !== "40") return;
      socket.send('40{"sid":"recipient"}');
      notify = (invitationId) =>
        socket.send(
          `42${JSON.stringify(["notification:changed", { kind: "created", invitationId }])}`,
        );
    });
  });

  await page.goto("/overview");
  await page.bringToFront();
  await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
  await expect.poll(() => notify).toBeDefined();

  function invite(id: string, name: string) {
    invitations.push({
      id,
      workspace: { id: name.toLowerCase(), name },
      role: "member",
      createdAt: "2026-12-21T18:00:00Z",
    });
    notify?.(id);
  }

  invite(first, "Studio");
  await expect(page.getByText("Вас пригласили в «Studio»")).toBeVisible();
  await page.getByRole("button", { name: "Позже" }).click();
  await expect(page.getByText("Вас пригласили в «Studio»")).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Принять приглашение в Studio" }),
  ).toBeVisible();
  expect(readId).toBeUndefined();

  invite(second, "Orbital");
  await page.getByRole("button", { name: "Посмотреть" }).click();
  await expect.poll(() => readId).toBe(second);
  await expect(page).toHaveURL(/\/overview$/);
  await expect(
    page.getByRole("button", { name: "Принять приглашение в Orbital" }),
  ).toBeVisible();
});
