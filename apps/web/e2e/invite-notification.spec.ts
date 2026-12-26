import { expect, test, type Page } from "@playwright/test";

const first = "b1addc92-836d-4016-95d2-79692a9bfc4d";
const second = "14bc6dd1-346b-4c93-a600-e2b231a6e289";
const user = { id: "user", name: "Анна Смирнова", email: "anna@example.com" };

test.beforeEach(async ({ page }) => {
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: user }));
  await page.route("**/api/workspaces", (route) => route.fulfill({ json: [] }));
});

async function mockInvitationSocket(page: Page) {
  const ready = Promise.withResolvers<{
    notify: (invitationId: string) => void;
    close: () => Promise<void>;
  }>();
  let connectionCount = 0;
  await page.routeWebSocket("**/socket.io/**", (socket) => {
    connectionCount++;
    socket.send(
      '0{"sid":"engine","upgrades":[],"pingInterval":25000,"pingTimeout":20000}',
    );
    socket.onMessage((packet) => {
      if (packet !== "40") return;
      socket.send('40{"sid":"recipient"}');
      ready.resolve({
        notify: (invitationId) =>
          socket.send(
            `42${JSON.stringify([
              "notification:changed",
              {
                kind: "created",
                type: "workspace_invitation",
                notificationId: invitationId,
                invitationId,
              },
            ])}`,
          ),
        close: () => socket.close({ code: 1001 }),
      });
    });
  });
  return { ready: ready.promise, getConnectionCount: () => connectionCount };
}

test("the invitation toast can be deferred or opened from a workspace", async ({
  page,
}, testInfo) => {
  const invitations: {
    id: string;
    workspace: { id: string; name: string };
    role: string;
    createdAt: string;
  }[] = [];
  let readId: string | undefined;
  const workspace = { id: "vector", name: "Vector", role: "member" };

  await page.route("**/api/workspaces", (route) =>
    route.fulfill({ json: [workspace] }),
  );
  await page.route("**/api/workspaces/vector", (route) =>
    route.fulfill({ json: workspace }),
  );
  await page.route("**/api/workspaces/vector/projects", (route) =>
    route.fulfill({ json: [{ id: "design", name: "Дизайн" }] }),
  );
  await page.route("**/api/workspaces/vector/direct-messages", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route("**/api/workspaces/vector/members", (route) =>
    route.fulfill({
      json: [
        {
          userId: user.id,
          name: user.name,
          email: user.email,
          role: "member",
          joinedAt: "2026-12-01T10:00:00Z",
        },
      ],
    }),
  );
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
  const socket = await mockInvitationSocket(page);

  await page.goto("/vector/members");
  await page.bringToFront();
  await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
  await expect(
    page.getByRole("heading", { name: "Команда и доступ" }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: /Участники\s*1/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Дизайн" })).toBeVisible();
  const { notify } = await socket.ready;

  function invite(id: string, name: string) {
    invitations.push({
      id,
      workspace: { id: name.toLowerCase(), name },
      role: "member",
      createdAt: "2026-12-21T18:00:00Z",
    });
    notify(id);
  }

  invite(first, "Studio");
  await expect(page.getByText("Вас пригласили в «Studio»")).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("workspace-invitation-toast.png"),
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Позже" }).click();
  await expect(page.getByText("Вас пригласили в «Studio»")).toBeHidden();
  await expect(page).toHaveURL(/\/vector\/members$/);
  expect(readId).toBeUndefined();

  invite(second, "Orbital");
  await page.getByRole("button", { name: "Посмотреть" }).click();
  await expect.poll(() => readId).toBe(second);
  await expect(page).toHaveURL(/\/overview$/);
  await expect(
    page.getByRole("button", { name: "Принять приглашение в Orbital" }),
  ).toBeVisible();
  expect(socket.getConnectionCount()).toBe(1);
});

test("an invitation received during the first overview request appears without a toast", async ({
  page,
}, testInfo) => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const invitation = {
    id: first,
    workspace: { id: "studio", name: "Studio" },
    role: "member",
    createdAt: "2026-12-21T18:00:00Z",
  };
  let created = false;

  await page.route("**/api/invitations", async (route) => {
    const snapshot = created ? [invitation] : [];
    if (!created) {
      started.resolve();
      await release.promise;
    }
    await route.fulfill({ json: snapshot });
  });
  await page.route("**/api/notifications", (route) =>
    route.fulfill({
      json: [
        {
          id: first,
          type: "workspace_invitation",
          data: { invitationId: first, workspace: invitation.workspace },
          createdAt: invitation.createdAt,
          readAt: null,
        },
      ],
    }),
  );
  const socket = await mockInvitationSocket(page);

  await page.goto("/overview");
  await page.bringToFront();
  await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
  try {
    await started.promise;
    const { notify } = await socket.ready;
    created = true;
    notify(first);
    await expect(
      page.getByRole("button", { name: "Принять приглашение в Studio" }),
    ).toBeVisible();
    await expect(page.getByText("Вас пригласили в «Studio»")).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath("overview-invitations.png"),
      animations: "disabled",
    });
  } finally {
    release.resolve();
  }
});

test("the overview fetches invitations missed while the shared socket reconnects", async ({
  page,
}) => {
  const socket = await mockInvitationSocket(page);
  const invitation = {
    id: first,
    workspace: { id: "studio", name: "Studio" },
    role: "member",
    createdAt: "2026-12-21T18:00:00Z",
  };
  await page.route("**/api/invitations", (route) =>
    route.fulfill({
      json: socket.getConnectionCount() > 1 ? [invitation] : [],
    }),
  );

  await page.goto("/overview");
  const { close } = await socket.ready;
  await expect(page.getByText(/Пока нет пространств/)).toBeVisible();
  expect(socket.getConnectionCount()).toBe(1);
  await close();

  await expect(
    page.getByRole("button", { name: "Принять приглашение в Studio" }),
  ).toBeVisible();
  expect(socket.getConnectionCount()).toBe(2);
  await expect(page.getByText("Вас пригласили в «Studio»")).toHaveCount(0);
});
