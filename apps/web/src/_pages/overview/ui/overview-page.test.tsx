import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { markLogoutRedirect } from "@/features/auth";
import { server } from "@/shared/api/mocks/node";
import { API_URL, ROUTES } from "@/shared/config";
import { sessionQueryKey } from "@/shared/api";

import { OverviewPage } from "./overview-page";

const { push, replace, router } = vi.hoisted(() => {
  const push = vi.fn();
  const replace = vi.fn();
  // useRouter в Next.js стабилен между рендерами: мок держит один и тот же
  // объект, иначе эффекты с router в зависимостях перезапускаются на каждый рендер.
  return { push, replace, router: { push, replace } };
});
const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: toastError } }));
const searchParams = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/overview",
  useSearchParams: () => searchParams,
}));
const base = `${API_URL}/api`;
const user = { id: "user", name: "Анна", email: "anna@example.com" };
const invitation = {
  id: "invitation",
  workspace: { id: "studio", name: "Studio" },
  role: "member",
  createdAt: "2026-12-01T10:00:00Z",
};

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <OverviewPage />
    </QueryClientProvider>,
  );
  return client;
}

beforeEach(() => {
  push.mockReset();
  replace.mockReset();
  toastError.mockReset();
  server.use(
    http.get(`${base}/auth/me`, () => HttpResponse.json(user)),
    http.get(`${base}/workspaces`, () => HttpResponse.json([])),
    http.get(`${base}/invitations`, () => HttpResponse.json([])),
  );
});

describe("OverviewPage", () => {
  it("reloads workspaces after accepting while the initial stale response is pending", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let requests = 0;
    let accepted = false;
    server.use(
      http.get(`${base}/workspaces`, async () => {
        requests++;
        if (requests === 1) {
          await gate;
          return HttpResponse.json([]);
        }
        return HttpResponse.json([
          { id: "studio", name: "Studio", role: "member" },
        ]);
      }),
      http.get(`${base}/invitations`, () =>
        HttpResponse.json(accepted ? [] : [invitation]),
      ),
      http.post(`${base}/invitations/invitation/accept`, () => {
        accepted = true;
        return HttpResponse.json({
          id: "studio",
          name: "Studio",
          role: "member",
        });
      }),
    );
    const client = renderPage();
    try {
      await waitFor(() => expect(requests).toBe(1));
      await userEvent.click(
        await screen.findByRole("button", {
          name: "Принять приглашение в Studio",
        }),
      );
      await waitFor(() => expect(requests).toBe(2));
      await waitFor(() =>
        expect(
          screen.queryByRole("button", { name: /Принять приглашение/ }),
        ).not.toBeInTheDocument(),
      );
      release();
      await userEvent.click(
        screen.getByRole("button", { name: "Пространства" }),
      );
      expect(
        await screen.findByRole("menuitem", { name: /Studio/ }),
      ).toBeVisible();
    } finally {
      release();
      client.clear();
    }
  });

  it("shows loading until private data arrives", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(`${base}/invitations`, async () => {
        await gate;
        return HttpResponse.json([]);
      }),
    );
    renderPage();
    expect(await screen.findByText("Загрузка приглашений…")).toHaveAttribute(
      "role",
      "status",
    );
    expect(screen.queryByText(/Пока нет пространств/)).not.toBeInTheDocument();
    release();
    expect(await screen.findByText(/Пока нет пространств/)).toBeInTheDocument();
  });

  it("disables invitation actions while the server is responding", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let accepted = false;
    server.use(
      http.get(`${base}/invitations`, () =>
        HttpResponse.json(accepted ? [] : [invitation]),
      ),
      http.post(`${base}/invitations/invitation/accept`, async () => {
        await gate;
        accepted = true;
        return HttpResponse.json({
          id: "studio",
          name: "Studio",
          role: "member",
        });
      }),
    );
    renderPage();
    const accept = await screen.findByRole("button", {
      name: "Принять приглашение в Studio",
    });
    await userEvent.click(accept);
    expect(accept).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Отклонить приглашение в Studio" }),
    ).toBeDisabled();
    release();
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Принять приглашение в Studio" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("refreshes a stale invitation after a 404 response", async () => {
    let expired = false;
    server.use(
      http.get(`${base}/invitations`, () =>
        HttpResponse.json(expired ? [] : [invitation]),
      ),
      http.post(`${base}/invitations/invitation/accept`, () => {
        expired = true;
        return new HttpResponse(null, { status: 404 });
      }),
    );
    renderPage();
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Принять приглашение в Studio",
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Принять приглашение в Studio" }),
      ).not.toBeInTheDocument(),
    );
    expect(toastError).toHaveBeenCalledWith(
      expect.stringContaining("уже не действует"),
    );
  });
  it("shows the centered loader while the session is pending", async () => {
    let releaseSession = () => {};
    const sessionGate = new Promise<void>((resolve) => {
      releaseSession = resolve;
    });
    server.use(
      http.get(`${base}/auth/me`, async () => {
        await sessionGate;
        return HttpResponse.json(user);
      }),
    );
    renderPage();
    try {
      const loader = await screen.findByRole("status", { name: "Загрузка" });
      expect(loader).toHaveAttribute("data-slot", "loader");
      expect(loader).toHaveClass(
        "flex",
        "w-full",
        "items-center",
        "justify-center",
        "min-h-dvh",
      );
      expect(
        loader.querySelectorAll('[data-slot="loader-square"]'),
      ).toHaveLength(7);
      expect(screen.queryByText("Загрузка…")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("heading", { level: 1 }),
      ).not.toBeInTheDocument();
    } finally {
      releaseSession();
    }
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      "Соберите команду",
    );
  });
  it("retries a session error without exposing the overview", async () => {
    server.use(
      http.get(
        `${base}/auth/me`,
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не удалось проверить сессию",
    );
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    server.use(http.get(`${base}/auth/me`, () => HttpResponse.json(user)));
    await userEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      "Соберите команду",
    );
  });

  it("redirects once when a protected query returns 401", async () => {
    let requests = 0;
    server.use(
      http.get(`${base}/workspaces`, () => {
        requests++;
        return new HttpResponse(null, { status: 401 });
      }),
    );
    renderPage();
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/login?returnTo=%2Foverview"),
    );
    expect(requests).toBe(1);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
  });
  it("shows the empty overview with a link to create a space", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      "Соберите команду",
    );
    expect(await screen.findByText(/Пока нет пространств/)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /синк/ })[0]).toHaveAttribute(
      "href",
      "/",
    );
    expect(
      screen.getByRole("link", { name: "Создать пространство" }),
    ).toHaveAttribute("href", "/create-workspace");
  });

  it("redirects without requesting protected data when the session is missing", async () => {
    let protectedRequests = 0;
    server.use(
      http.get(
        `${base}/auth/me`,
        () => new HttpResponse(null, { status: 401 }),
      ),
      http.get(`${base}/workspaces`, () => {
        protectedRequests++;
        return HttpResponse.json([]);
      }),
    );
    renderPage();
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/login?returnTo=%2Foverview"),
    );
    expect(protectedRequests).toBe(0);
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
  });

  it("после явного выхода уводит на чистый /login", async () => {
    server.use(
      http.get(
        `${base}/auth/me`,
        () => new HttpResponse(null, { status: 401 }),
      ),
    );
    const client = renderPage();
    markLogoutRedirect(client);
    await waitFor(() => expect(replace).toHaveBeenCalledWith(ROUTES.LOGIN));
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalledWith("/login?returnTo=%2Foverview");
  });

  it("поздний 401 после явного выхода не добавляет returnTo", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let acceptRequests = 0;
    server.use(
      http.get(`${base}/invitations`, () => HttpResponse.json([invitation])),
      http.post(`${base}/invitations/invitation/accept`, async () => {
        acceptRequests++;
        await gate;
        return HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        );
      }),
    );
    const client = renderPage();
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Принять приглашение в Studio",
      }),
    );
    await waitFor(() => expect(acceptRequests).toBe(1));
    // Явный выход: сессия уже null, вход — на чистый /login.
    markLogoutRedirect(client);
    client.setQueryData(sessionQueryKey, null);
    await waitFor(() => expect(replace).toHaveBeenCalledWith(ROUTES.LOGIN));
    // Поздний 401 незавершённой мутации: сессии уже нет, returnTo не добавляется.
    release();
    await waitFor(() => expect(client.isMutating()).toBe(0));
    // Даём рендеру и эффекту перезапуститься, чтобы поздний 401 не ушёл незамеченным.
    await act(async () => {
      await new Promise((done) => setTimeout(done, 0));
    });
    expect(replace).toHaveBeenCalledWith(ROUTES.LOGIN);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalledWith("/login?returnTo=%2Foverview");
  });

  it("принимает приглашение и переходит в принятое пространство", async () => {
    let accepted = false;
    server.use(
      http.get(`${base}/invitations`, () =>
        HttpResponse.json(accepted ? [] : [invitation]),
      ),
      http.get(`${base}/workspaces`, () =>
        HttpResponse.json(
          accepted ? [{ id: "studio", name: "Studio", role: "member" }] : [],
        ),
      ),
      http.post(`${base}/invitations/invitation/accept`, () => {
        accepted = true;
        return HttpResponse.json({
          id: "studio",
          name: "Studio",
          role: "member",
        });
      }),
    );
    renderPage();
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Принять приглашение в Studio",
      }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Приглашение принято",
    );
    await waitFor(() => expect(push).toHaveBeenCalledWith("/studio/members"));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /Принять приглашение/ }),
      ).not.toBeInTheDocument(),
    );
    expect(replace).not.toHaveBeenCalled();
  });

  it.each(["accept", "decline"] as const)(
    "allows another invitation action after %s while workspaces refresh",
    async (firstAction) => {
      const secondInvitation = {
        ...invitation,
        id: "second-invitation",
        workspace: { id: "orbit", name: "Orbit" },
      };
      let invitations = [invitation, secondInvitation];
      let workspaceRequests = 0;
      let releaseWorkspaces = () => {};
      let markWorkspaceRefreshStarted = () => {};
      const workspaceGate = new Promise<void>((resolve) => {
        releaseWorkspaces = resolve;
      });
      const workspaceRefreshStarted = new Promise<void>((resolve) => {
        markWorkspaceRefreshStarted = resolve;
      });

      server.use(
        http.get(`${base}/invitations`, () => HttpResponse.json(invitations)),
        http.get(`${base}/workspaces`, async () => {
          workspaceRequests++;
          if (workspaceRequests === 1) return HttpResponse.json([]);
          markWorkspaceRefreshStarted();
          await workspaceGate;
          return HttpResponse.json([]);
        }),
        http.post(`${base}/invitations/:id/:action`, ({ params }) => {
          invitations = invitations.filter(({ id }) => id !== params.id);
          if (params.action === "accept") {
            return HttpResponse.json({
              id: "studio",
              name: "Studio",
              role: "member",
            });
          }
          return new HttpResponse(null, { status: 204 });
        }),
      );

      renderPage();
      try {
        await waitFor(() => expect(workspaceRequests).toBe(1));
        const firstActionButtonName =
          firstAction === "accept"
            ? "Принять приглашение в Studio"
            : "Отклонить приглашение в Studio";
        await userEvent.click(
          await screen.findByRole("button", { name: firstActionButtonName }),
        );
        await workspaceRefreshStarted;
        await waitFor(() =>
          expect(
            screen.queryByRole("button", { name: firstActionButtonName }),
          ).not.toBeInTheDocument(),
        );

        const acceptSecond = screen.getByRole("button", {
          name: "Принять приглашение в Orbit",
        });
        await waitFor(() => expect(acceptSecond).toBeEnabled());
        await userEvent.click(acceptSecond);
        await waitFor(() =>
          expect(
            screen.queryByRole("button", {
              name: "Принять приглашение в Orbit",
            }),
          ).not.toBeInTheDocument(),
        );
      } finally {
        releaseWorkspaces();
      }
    },
  );

  it("keeps the acceptance notice accurate when refreshing workspaces fails", async () => {
    let accepted = false;
    let workspaceRequests = 0;
    server.use(
      http.get(`${base}/invitations`, () =>
        HttpResponse.json(accepted ? [] : [invitation]),
      ),
      http.get(`${base}/workspaces`, () => {
        workspaceRequests++;
        if (workspaceRequests === 1) return HttpResponse.json([]);
        if (workspaceRequests === 2)
          return new HttpResponse(null, { status: 500 });
        return HttpResponse.json([
          { id: "studio", name: "Studio", role: "member" },
        ]);
      }),
      http.post(`${base}/invitations/invitation/accept`, () => {
        accepted = true;
        return HttpResponse.json({
          id: "studio",
          name: "Studio",
          role: "member",
        });
      }),
    );
    renderPage();

    await userEvent.click(
      await screen.findByRole("button", {
        name: "Принять приглашение в Studio",
      }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      /^Приглашение принято\.$/,
    );
    await userEvent.click(screen.getByRole("button", { name: "Пространства" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не удалось загрузить пространства.",
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      /^Приглашение принято\.$/,
    );

    await userEvent.click(
      screen.getByRole("menuitem", { name: "Повторить загрузку пространств" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Пространства" }));
    expect(
      await screen.findByRole("menuitem", { name: /Studio/ }),
    ).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      /^Приглашение принято\.$/,
    );
  });

  it("keeps an invitation after a failed decline and allows retry", async () => {
    let declined = false;
    let attempts = 0;
    server.use(
      http.get(`${base}/invitations`, () =>
        HttpResponse.json(declined ? [] : [invitation]),
      ),
      http.post(`${base}/invitations/invitation/decline`, () => {
        if (++attempts === 1) return new HttpResponse(null, { status: 500 });
        declined = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderPage();
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Отклонить приглашение в Studio",
      }),
    );
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        expect.stringContaining("Не удалось"),
      ),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Отклонить приглашение в Studio" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /Отклонить приглашение/ }),
      ).not.toBeInTheDocument(),
    );
  });

  it("shows a recoverable data error instead of the empty state", async () => {
    server.use(
      http.get(
        `${base}/workspaces`,
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    renderPage();
    await userEvent.click(
      await screen.findByRole("button", { name: "Пространства" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не удалось загрузить пространства",
    );
    expect(screen.queryByText(/Пока нет пространств/)).not.toBeInTheDocument();
    server.use(http.get(`${base}/workspaces`, () => HttpResponse.json([])));
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Повторить загрузку пространств" }),
    );
    expect(await screen.findByText(/Пока нет пространств/)).toBeInTheDocument();
  });

  it("keeps workspace errors and invitation loading independent", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(
        `${base}/workspaces`,
        () => new HttpResponse(null, { status: 500 }),
      ),
      http.get(`${base}/invitations`, async () => {
        await gate;
        return HttpResponse.json([]);
      }),
    );

    try {
      renderPage();
      await userEvent.click(
        await screen.findByRole("button", { name: "Пространства" }),
      );
      expect(
        await screen.findByText("Не удалось загрузить пространства."),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("menuitem", {
          name: "Повторить загрузку пространств",
        }),
      ).toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent(
        "Загрузка приглашений",
      );
    } finally {
      release();
    }
  });

  it("shows invitation errors while workspaces load and retries only invitations", async () => {
    let release = () => {};
    let workspaceRequests = 0;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(`${base}/workspaces`, async () => {
        workspaceRequests++;
        await gate;
        return HttpResponse.json([]);
      }),
      http.get(
        `${base}/invitations`,
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    try {
      renderPage();
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Не удалось загрузить приглашения",
      );
      await userEvent.click(
        screen.getByRole("button", { name: "Пространства" }),
      );
      expect(await screen.findByRole("status")).toHaveTextContent(
        "Загружаем пространства",
      );
      await userEvent.keyboard("{Escape}");
      server.use(
        http.get(`${base}/invitations`, () => HttpResponse.json([invitation])),
      );
      await userEvent.click(
        screen.getByRole("button", { name: "Повторить загрузку приглашений" }),
      );
      expect(
        await screen.findByRole("button", {
          name: "Принять приглашение в Studio",
        }),
      ).toBeInTheDocument();
      expect(workspaceRequests).toBe(1);
    } finally {
      release();
    }
  });

  it("keeps invitations actionable when workspaces fail", async () => {
    server.use(
      http.get(
        `${base}/workspaces`,
        () => new HttpResponse(null, { status: 500 }),
      ),
      http.get(`${base}/invitations`, () => HttpResponse.json([invitation])),
    );
    renderPage();
    expect(
      await screen.findByRole("button", {
        name: "Принять приглашение в Studio",
      }),
    ).toBeEnabled();
  });

  it("logs out and removes private cached data", async () => {
    server.use(
      http.post(
        `${base}/auth/logout`,
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    const client = renderPage();
    await userEvent.click(await screen.findByText("Анна"));
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Выйти" }),
    );
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
    expect(client.getQueryData(["/api/workspaces"])).toBeUndefined();
  });

  it("clears private data and redirects when logout reports an expired session", async () => {
    server.use(
      http.post(
        `${base}/auth/logout`,
        () => new HttpResponse(null, { status: 401 }),
      ),
    );
    const client = renderPage();
    client.setQueryData(["private-test"], "secret");
    await userEvent.click(await screen.findByRole("button", { name: "Анна" }));
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Выйти" }),
    );
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
    expect(client.getQueryData(["private-test"])).toBeUndefined();
    expect(client.getQueryData(sessionQueryKey)).toBeNull();
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
  });
});
