import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL, ROUTES } from "@/shared/config";
import type { DirectMessage } from "@/shared/api";

import { WorkspaceSidebar } from "./workspace-sidebar";

const push = vi.fn();
let pathname = "/";

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => pathname,
}));

vi.mock("sonner", () => ({
  toast: { error: toastError, success: vi.fn() },
}));

const orbitalId = "6f1c1c3e-0000-4000-8000-000000000001";
const studioId = "6f1c1c3e-0000-4000-8000-000000000002";

const workspaces = [
  { id: orbitalId, name: "Orbital", role: "owner" },
  { id: studioId, name: "Studio", role: "member" },
];

const directMessages: DirectMessage[] = [
  {
    id: "6f1c1c3e-0000-4000-8000-000000000003",
    workspaceId: orbitalId,
    otherUser: {
      id: "6f1c1c3e-0000-4000-8000-000000000004",
      name: "Максим Волков",
      isMember: true,
    },
    lastChangeSeq: "2",
    lastMessageAt: "2026-12-16T10:00:00.000Z",
    createdAt: "2026-12-16T09:00:00.000Z",
  },
  {
    id: "6f1c1c3e-0000-4000-8000-000000000005",
    workspaceId: orbitalId,
    otherUser: {
      id: "6f1c1c3e-0000-4000-8000-000000000006",
      name: "Елена Орлова",
      isMember: true,
    },
    lastChangeSeq: "0",
    lastMessageAt: null,
    createdAt: "2026-12-16T08:00:00.000Z",
  },
];

function mockApi(logout = vi.fn()) {
  server.use(
    http.get(`${API_URL}/api/auth/me`, () =>
      HttpResponse.json({
        id: "6f1c1c3e-0000-4000-8000-000000000001",
        name: "Анна Смирнова",
        email: "anna@orbital.team",
      }),
    ),
    http.get(`${API_URL}/api/workspaces`, () => HttpResponse.json(workspaces)),
    http.get(`${API_URL}/api/workspaces/:id/direct-messages`, () =>
      HttpResponse.json([]),
    ),
    http.post(`${API_URL}/api/auth/logout`, () => {
      logout();

      return new HttpResponse(null, { status: 204 });
    }),
  );

  return logout;
}

function renderSidebar(overview = false, workspaceId = orbitalId) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      {overview ? (
        <WorkspaceSidebar mode="overview" />
      ) : (
        <WorkspaceSidebar workspaceId={workspaceId} />
      )}
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  push.mockClear();
  toastError.mockClear();
  pathname = ROUTES.workspaceMembers(orbitalId);
});

describe("WorkspaceSidebar", () => {
  it("retries a failed workspace request from the workspace menu", async () => {
    mockApi();
    let attempts = 0;
    server.use(
      http.get(`${API_URL}/api/workspaces`, () => {
        attempts++;
        return attempts === 1
          ? new HttpResponse(null, { status: 500 })
          : HttpResponse.json(workspaces);
      }),
    );
    renderSidebar();
    await userEvent.click(screen.getByRole("button", { name: "Пространства" }));
    expect(await screen.findByRole("alert")).toBeVisible();
    await userEvent.click(screen.getByRole("menuitem", { name: /Повторить/ }));
    expect(
      await screen.findByRole("button", { name: /Orbital/ }),
    ).toBeVisible();
    expect(attempts).toBe(2);
  });

  it.each([false, true])(
    "recovers from a session error without requesting private data first (overview=%s)",
    async (overview) => {
      mockApi();
      let attempts = 0;
      let privateRequests = 0;
      server.use(
        http.get(`${API_URL}/api/auth/me`, () => {
          attempts++;
          return attempts === 1
            ? new HttpResponse(null, { status: 500 })
            : HttpResponse.json({
                id: orbitalId,
                name: "Анна",
                email: "anna@example.com",
              });
        }),
        http.get(`${API_URL}/api/workspaces`, () => {
          privateRequests++;
          return HttpResponse.json(workspaces);
        }),
      );
      renderSidebar(overview);
      await userEvent.click(
        screen.getByRole("button", { name: "Пространства" }),
      );
      expect(await screen.findByRole("alert")).toBeVisible();
      expect(
        screen.queryByText("Загружаем пространства…"),
      ).not.toBeInTheDocument();
      expect(privateRequests).toBe(0);
      await userEvent.click(
        screen.getByRole("menuitem", { name: /Повторить/ }),
      );
      await waitFor(() => expect(privateRequests).toBe(1));
      await userEvent.click(
        screen.getByRole("button", {
          name: overview ? "Пространства" : /Orbital/,
        }),
      );
      expect(
        await screen.findByRole("menuitem", { name: /Studio/ }),
      ).toBeVisible();
    },
  );

  it("shows overview navigation without a selected workspace or workspace links", async () => {
    mockApi();
    server.use(
      http.get(`${API_URL}/api/workspaces`, () => HttpResponse.json([])),
    );
    renderSidebar(true);
    expect(
      await screen.findByRole("button", { name: /Анна Смирнова/ }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: /синк/ })).toHaveAttribute(
      "href",
      ROUTES.OVERVIEW,
    );
    expect(
      screen.queryByRole("link", { name: "Участники" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("navigation", { name: "Разделы пространства" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Личные настройки" }),
    ).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Пространства" }));
    expect(await screen.findByText("Пока нет пространств")).toBeVisible();
    expect(
      screen.getByRole("menuitem", { name: /Создать пространство/ }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(push).not.toHaveBeenCalled();
  });

  it("does not request private workspaces without a session", async () => {
    mockApi();
    let privateRequests = 0;
    server.use(
      http.get(
        `${API_URL}/api/auth/me`,
        () => new HttpResponse(null, { status: 401 }),
      ),
      http.get(`${API_URL}/api/workspaces`, () => {
        privateRequests++;
        return HttpResponse.json([]);
      }),
    );
    renderSidebar(true);
    await userEvent.click(screen.getByRole("button", { name: "Пространства" }));
    await screen.findByRole("button", { name: "Профиль" });
    expect(privateRequests).toBe(0);
  });
  it("показывает название пространства и переключается на другое", async () => {
    const user = userEvent.setup();
    mockApi();
    renderSidebar();

    const trigger = await screen.findByRole("button", { name: /Orbital/ });
    await user.click(trigger);

    expect(
      await screen.findByRole("menuitem", { name: /Studio/ }),
    ).toBeVisible();

    await user.click(screen.getByRole("menuitem", { name: /Studio/ }));

    expect(push).toHaveBeenCalledWith(ROUTES.workspaceMembers(studioId));
  });

  it("ведёт на создание пространства из меню", async () => {
    const user = userEvent.setup();
    mockApi();
    renderSidebar();

    await user.click(await screen.findByRole("button", { name: /Orbital/ }));
    await user.click(
      await screen.findByRole("menuitem", { name: /Создать пространство/ }),
    );

    expect(push).toHaveBeenCalledWith(ROUTES.CREATE_WORKSPACE);
  });

  it("показывает ссылку на участников и карточку пользователя", async () => {
    mockApi();
    renderSidebar();

    const membersLink = await screen.findByRole("link", { name: "Участники" });
    expect(membersLink).toHaveAttribute(
      "href",
      ROUTES.workspaceMembers(orbitalId),
    );
    expect(membersLink).toHaveAttribute("aria-current", "page");
    expect(await screen.findByText("Анна Смирнова")).toBeVisible();
  });

  it("ведёт «Создать проект» на страницу создания в текущем пространстве", async () => {
    mockApi();
    renderSidebar(false, orbitalId);
    const link = await screen.findByRole("link", { name: "Создать проект" });
    expect(link).toHaveAttribute("href", ROUTES.workspaceNewProject(orbitalId));
  });

  it("скрывает создание проекта от участника пространства", async () => {
    mockApi();
    renderSidebar(false, studioId);
    await screen.findByRole("button", { name: /Studio/ });
    expect(
      screen.queryByRole("link", { name: "Создать проект" }),
    ).not.toBeInTheDocument();
  });

  it("не помечает ссылку на участников текущей на другой странице", async () => {
    pathname = `${ROUTES.workspaceMembers(orbitalId)}/settings`;
    mockApi();
    renderSidebar();

    const membersLink = await screen.findByRole("link", { name: "Участники" });
    expect(membersLink).not.toHaveAttribute("aria-current");
  });

  it("отключает разделы без бэкенда, не убирая их из дерева доступности", async () => {
    mockApi();
    renderSidebar();

    const disabledItem = await screen.findByRole("button", {
      name: /Моя работа/,
    });
    expect(disabledItem).toBeDisabled();
    expect(disabledItem).toHaveAttribute("aria-disabled", "true");
  });

  it("сообщает об ошибке, если выход не удался", async () => {
    const user = userEvent.setup();
    mockApi();
    server.use(
      http.post(`${API_URL}/api/auth/logout`, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Server error" },
          { status: 500 },
        ),
      ),
    );
    renderSidebar();

    await user.click(
      await screen.findByRole("button", { name: /Анна Смирнова/ }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Выйти" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Не удалось выйти, попробуйте ещё раз",
      ),
    );
  });

  it("выходит из аккаунта из меню пользователя", async () => {
    const user = userEvent.setup();
    const logout = mockApi();
    renderSidebar();

    await user.click(
      await screen.findByRole("button", { name: /Анна Смирнова/ }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Выйти" }));

    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
  });

  it("показывает пустой список личных переписок", async () => {
    mockApi();
    renderSidebar();

    expect(await screen.findByText("Пока нет переписок")).toBeVisible();
    expect(screen.getByText("Личные сообщения")).toBeVisible();
  });

  it.each([orbitalId, studioId])(
    "показывает личные переписки текущего пространства (%s)",
    async (workspaceId) => {
      mockApi();

      const requestedWorkspaces: string[] = [];

      server.use(
        http.get(
          `${API_URL}/api/workspaces/:id/direct-messages`,
          ({ params }) => {
            requestedWorkspaces.push(String(params.id));

            return HttpResponse.json(
              directMessages.map((conversation) => ({
                ...conversation,
                workspaceId,
              })),
            );
          },
        ),
      );

      renderSidebar(false, workspaceId);

      expect(
        await screen.findByRole("link", { name: "Максим Волков" }),
      ).toBeVisible();

      expect(screen.getByRole("link", { name: "Елена Орлова" })).toBeVisible();

      expect(requestedWorkspaces).toEqual([workspaceId]);
      expect(screen.queryByText("Пока нет переписок")).not.toBeInTheDocument();
    },
  );

  it("формирует ссылки на переписки и выделяет текущую", async () => {
    const maximHref = ROUTES.workspaceDirectMessage(
      orbitalId,
      directMessages[0].id,
    );

    const elenaHref = ROUTES.workspaceDirectMessage(
      orbitalId,
      directMessages[1].id,
    );

    pathname = maximHref;

    mockApi();

    server.use(
      http.get(`${API_URL}/api/workspaces/:id/direct-messages`, () =>
        HttpResponse.json(directMessages),
      ),
    );

    renderSidebar();

    const activeLink = await screen.findByRole("link", {
      name: "Максим Волков",
    });

    const inactiveLink = screen.getByRole("link", {
      name: "Елена Орлова",
    });

    expect(activeLink).toHaveAttribute("href", maximHref);
    expect(activeLink).toHaveAttribute("aria-current", "page");

    expect(inactiveLink).toHaveAttribute("href", elenaHref);
    expect(inactiveLink).not.toHaveAttribute("aria-current");
  });

  it("показывает состояние загрузки до получения переписок", async () => {
    mockApi();

    let releaseResponse = () => {};

    const responseGate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });

    server.use(
      http.get(`${API_URL}/api/workspaces/:id/direct-messages`, async () => {
        await responseGate;

        return HttpResponse.json(directMessages);
      }),
    );

    renderSidebar();

    try {
      expect(await screen.findByText("Загрузка переписок")).toBeInTheDocument();

      expect(screen.queryByText("Пока нет переписок")).not.toBeInTheDocument();

      expect(
        screen.queryByRole("link", { name: "Максим Волков" }),
      ).not.toBeInTheDocument();

      releaseResponse();

      expect(
        await screen.findByRole("link", { name: "Максим Волков" }),
      ).toBeVisible();

      expect(screen.queryByText("Загрузка переписок")).not.toBeInTheDocument();
    } finally {
      releaseResponse();
    }
  });

  it("повторяет загрузку личных переписок после ошибки", async () => {
    const user = userEvent.setup();

    mockApi();

    let attempts = 0;

    server.use(
      http.get(`${API_URL}/api/workspaces/:id/direct-messages`, () => {
        attempts++;

        return attempts === 1
          ? new HttpResponse(null, { status: 500 })
          : HttpResponse.json(directMessages);
      }),
    );

    renderSidebar();

    expect(
      await screen.findByText("Не удалось загрузить переписки"),
    ).toBeVisible();

    expect(screen.getByText("Личные сообщения")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Повторить" }));

    expect(
      await screen.findByRole("link", { name: "Максим Волков" }),
    ).toBeVisible();

    expect(
      screen.queryByText("Не удалось загрузить переписки"),
    ).not.toBeInTheDocument();

    expect(
      screen.queryByRole("button", { name: "Повторить" }),
    ).not.toBeInTheDocument();

    expect(attempts).toBe(2);
  });

  it.each([false, true])(
    "не запрашивает переписки без доступного текущего пространства (overview=%s)",
    async (overview) => {
      mockApi();

      const directMessagesRequest = vi.fn();

      server.use(
        http.get(`${API_URL}/api/workspaces/:id/direct-messages`, () => {
          directMessagesRequest();

          return HttpResponse.json([]);
        }),
      );

      const unavailableWorkspaceId = "6f1c1c3e-0000-4000-8000-000000000099";

      renderSidebar(overview, unavailableWorkspaceId);

      await userEvent.click(
        screen.getByRole("button", { name: "Пространства" }),
      );

      expect(
        await screen.findByRole("menuitem", { name: /Studio/ }),
      ).toBeVisible();

      expect(screen.queryByText("Личные сообщения")).not.toBeInTheDocument();

      expect(directMessagesRequest).not.toHaveBeenCalled();
    },
  );

  it("не запрашивает личные переписки без пользовательской сессии", async () => {
    mockApi();

    const directMessagesRequest = vi.fn();

    server.use(
      http.get(
        `${API_URL}/api/auth/me`,
        () => new HttpResponse(null, { status: 401 }),
      ),
      http.get(`${API_URL}/api/workspaces/:id/direct-messages`, () => {
        directMessagesRequest();

        return HttpResponse.json([]);
      }),
    );

    renderSidebar();

    await screen.findByRole("button", { name: "Профиль" });

    expect(screen.queryByText("Личные сообщения")).not.toBeInTheDocument();

    expect(directMessagesRequest).not.toHaveBeenCalled();
  });
});
