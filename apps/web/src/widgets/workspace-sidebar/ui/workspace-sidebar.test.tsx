import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthGuard, AuthProvider } from "@/features/auth";
import { server } from "@/shared/api/mocks/node";
import { API_URL, ROUTES } from "@/shared/config";
import type { DirectMessage, WorkspaceMember } from "@/shared/api";
import {
  getConversationsControllerFindDirectMessagesQueryKey,
  sessionQueryKey,
} from "@/shared/api";

import { WorkspaceSidebar } from "./workspace-sidebar";
import { SidebarMobile } from "./sidebar-mobile";

const push = vi.fn();
const replace = vi.fn();
const searchParams = new URLSearchParams();
let pathname = "/";

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace }),
  usePathname: () => pathname,
  useSearchParams: () => searchParams,
}));

vi.mock("sonner", () => ({
  toast: { error: toastError, success: vi.fn() },
}));

const orbitalId = "6f1c1c3e-0000-4000-8000-000000000001";
const studioId = "6f1c1c3e-0000-4000-8000-000000000002";

// Примеры сущностей из API для секций сайдбара (формат — generated model).
const PROJECT = {
  id: "6f1c1c3e-0000-4000-8000-000000000010",
  name: "Реальный проект",
  description: "Описание",
  role: "developer",
};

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
    lastReadSeq: "0",
    unreadCount: 0,
    mentionCount: 0,
    firstUnreadSeq: null,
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
    lastReadSeq: "0",
    unreadCount: 0,
    mentionCount: 0,
    firstUnreadSeq: null,
    lastMessageAt: null,
    createdAt: "2026-12-16T08:00:00.000Z",
  },
];

const workspaceMembers: WorkspaceMember[] = [
  {
    userId: orbitalId,
    name: "Анна Смирнова",
    email: "anna@orbital.team",
    role: "owner",
    joinedAt: "2026-12-16T08:00:00.000Z",
  },
  {
    userId: directMessages[0].otherUser.id,
    name: "Максим Волков",
    email: "maxim@orbital.team",
    role: "member",
    joinedAt: "2026-12-16T08:00:00.000Z",
  },
  {
    userId: directMessages[1].otherUser.id,
    name: "Елена Орлова",
    email: "elena@orbital.team",
    role: "member",
    joinedAt: "2026-12-16T08:00:00.000Z",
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
    http.get(`${API_URL}/api/workspaces/:id/members`, () =>
      HttpResponse.json(workspaceMembers),
    ),
    http.post(`${API_URL}/api/auth/logout`, () => {
      logout();

      return new HttpResponse(null, { status: 204 });
    }),
  );

  return logout;
}

function renderSidebar(
  overview = false,
  workspaceId = orbitalId,
  withAuthGuard = false,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const sidebar = overview ? (
    <WorkspaceSidebar mode="overview" />
  ) : (
    <WorkspaceSidebar workspaceId={workspaceId} />
  );
  const content = withAuthGuard ? (
    <AuthProvider>
      <AuthGuard mode="protected">{sidebar}</AuthGuard>
    </AuthProvider>
  ) : (
    sidebar
  );

  return render(
    <QueryClientProvider client={queryClient}>{content}</QueryClientProvider>,
  );
}

async function openDirectMessageDialog(
  user: ReturnType<typeof userEvent.setup>,
) {
  await user.click(
    await screen.findByRole("button", {
      name: "Новое личное сообщение",
    }),
  );

  return screen.findByRole("dialog", {
    name: "Новое личное сообщение",
  });
}

beforeEach(() => {
  push.mockClear();
  replace.mockClear();
  toastError.mockClear();
  pathname = ROUTES.workspaceMembers(orbitalId);
});

describe("WorkspaceSidebar", () => {
  it.each(["/home", "/home/"])("marks Home as active at %s", async (path) => {
    mockApi();
    pathname = path;
    renderSidebar(true);
    const navigation = screen.getByRole("navigation", {
      name: "Общая навигация",
    });
    const home = await within(navigation).findByRole("link", {
      name: "Главная",
    });
    expect(home).toHaveAttribute("aria-current", "page");
    expect(home).toHaveAttribute("data-variant", "selected");
  });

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
    renderSidebar(true);
    expect(
      await screen.findByRole("button", { name: /Анна Смирнова/ }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: /синк/ })).toHaveAttribute(
      "href",
      ROUTES.LANDING,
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
  });

  it("в режиме обзора меню переключает на пространство и ведёт на создание пространства", async () => {
    const user = userEvent.setup();
    mockApi();
    renderSidebar(true);

    await user.click(
      await screen.findByRole("button", { name: "Пространства" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: /Studio/ }));

    expect(push).toHaveBeenCalledWith(ROUTES.workspaceMembers(studioId));

    push.mockClear();
    await user.click(screen.getByRole("button", { name: "Пространства" }));
    await user.click(
      await screen.findByRole("menuitem", { name: /Создать пространство/ }),
    );

    expect(push).toHaveBeenCalledWith(ROUTES.CREATE_WORKSPACE);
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

  it("логотип в режиме пространства ведёт на лендинг", async () => {
    mockApi();
    renderSidebar();

    const logoLink = await screen.findByRole("link", { name: /синк/ });
    expect(logoLink).toHaveAttribute("href", ROUTES.LANDING);
  });

  it("логотип в режиме обзора ведёт на лендинг", async () => {
    mockApi();
    server.use(
      http.get(`${API_URL}/api/workspaces`, () => HttpResponse.json([])),
    );
    renderSidebar(true);

    const logoLink = await screen.findByRole("link", { name: /синк/ });
    expect(logoLink).toHaveAttribute("href", ROUTES.LANDING);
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

  it("показывает «Создать проект» при ошибке загрузки проектов", async () => {
    mockApi();
    server.use(
      http.get(`${API_URL}/api/workspaces/:workspaceId/projects`, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Server error" },
          { status: 500 },
        ),
      ),
    );
    renderSidebar(false, orbitalId);

    const link = await screen.findByRole("link", { name: "Создать проект" });
    expect(link).toHaveAttribute("href", ROUTES.workspaceNewProject(orbitalId));
    expect(await screen.findByText("Не удалось загрузить")).toBeVisible();
  });

  it("не помечает ссылку на участников текущей на другой странице", async () => {
    pathname = `${ROUTES.workspaceMembers(orbitalId)}/settings`;
    mockApi();
    renderSidebar();

    const membersLink = await screen.findByRole("link", { name: "Участники" });
    expect(membersLink).not.toHaveAttribute("aria-current");
  });

  it("показывает реальные проекты из API", async () => {
    mockApi();
    server.use(
      http.get(`${API_URL}/api/workspaces/:workspaceId/projects`, () =>
        HttpResponse.json([PROJECT]),
      ),
    );
    renderSidebar();

    const projectLink = await screen.findByRole("link", {
      name: PROJECT.name,
    });
    expect(projectLink).toHaveAttribute(
      "href",
      ROUTES.workspaceProject(orbitalId, PROJECT.id),
    );
    expect(screen.getByText(PROJECT.name)).toHaveClass(
      "min-w-0",
      "flex-1",
      "truncate",
    );
    expect(
      screen.queryByRole("link", { name: "Доска задач" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "GitHub" }),
    ).not.toBeInTheDocument();
  });

  it("показывает GitHub только администратору проекта", async () => {
    mockApi();
    server.use(
      http.get(`${API_URL}/api/workspaces/:workspaceId/projects`, () =>
        HttpResponse.json([
          { ...PROJECT, role: "project_admin" },
          {
            ...PROJECT,
            id: "6f1c1c3e-0000-4000-8000-000000000020",
            name: "Проект без доступа",
            role: "developer",
          },
        ]),
      ),
    );
    renderSidebar();

    const githubLinks = await screen.findAllByRole("link", {
      name: "GitHub",
    });
    expect(githubLinks).toHaveLength(1);
    expect(githubLinks[0]).toHaveAttribute(
      "href",
      ROUTES.workspaceProjectGithub(orbitalId, PROJECT.id),
    );
  });

  it("подсвечивает GitHub в сайдбаре на странице настроек", async () => {
    mockApi();
    server.use(
      http.get(`${API_URL}/api/workspaces/:workspaceId/projects`, () =>
        HttpResponse.json([{ ...PROJECT, role: "project_admin" }]),
      ),
    );
    pathname = ROUTES.workspaceProjectGithub(orbitalId, PROJECT.id);
    renderSidebar();

    expect(await screen.findByRole("link", { name: "GitHub" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.queryByRole("link", { name: "Доска задач" }),
    ).not.toBeInTheDocument();
  });

  it("не отображает демонстрационные пункты сайдбара", async () => {
    mockApi();
    renderSidebar();

    expect(await screen.findByText("Проекты")).toBeVisible();
    expect(
      screen.queryByText(/Моя работа|Веб-платформа/),
    ).not.toBeInTheDocument();
  });

  it("показывает ошибку загрузки проектов", async () => {
    mockApi();
    server.use(
      http.get(`${API_URL}/api/workspaces/:workspaceId/projects`, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Server error" },
          { status: 500 },
        ),
      ),
    );
    renderSidebar();

    const error = await screen.findByText("Не удалось загрузить");
    expect(error).toHaveAttribute("role", "alert");
    expect(error).toBeVisible();
  });

  it("загрузка показывает компактный loader", async () => {
    mockApi();
    server.use(
      http.get(`${API_URL}/api/workspaces/:workspaceId/projects`, async () => {
        await delay(10_000);
        return HttpResponse.json([]);
      }),
    );
    renderSidebar();

    const loading = await screen.findByRole("status", { name: "Загрузка" });
    expect(loading).toHaveAttribute("data-slot", "loader");
    expect(loading).toHaveClass(
      "[--loader-unit:0.75rem]",
      "justify-center",
      "text-sidebar-primary",
    );
    expect(loading).not.toHaveClass("text-primary");
    expect(
      loading.querySelectorAll('[data-slot="loader-square"]'),
    ).toHaveLength(7);
    expect(screen.queryByText("Загрузка…")).not.toBeInTheDocument();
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
    expect(replace).not.toHaveBeenCalled();
  });

  it("выходит из аккаунта из меню пользователя", async () => {
    const user = userEvent.setup();
    const logout = mockApi();
    renderSidebar(false, orbitalId, true);

    await user.click(
      await screen.findByRole("button", { name: /Анна Смирнова/ }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Выйти" }));

    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(replace).toHaveBeenCalledWith(ROUTES.LOGIN));
    expect(replace).toHaveBeenCalledTimes(1);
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

  it("показывает загрузку при повторном запросе после ошибки фонового обновления", async () => {
    const user = userEvent.setup();
    mockApi();

    let attempts = 0;
    let releaseResponse = () => {};

    const responseGate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });

    server.use(
      http.get(`${API_URL}/api/workspaces/:id/direct-messages`, async () => {
        attempts++;

        if (attempts === 2) {
          return new HttpResponse(null, { status: 500 });
        }

        if (attempts === 3) {
          await responseGate;
        }

        return HttpResponse.json(directMessages);
      }),
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <WorkspaceSidebar workspaceId={orbitalId} />
      </QueryClientProvider>,
    );

    try {
      expect(
        await screen.findByRole("link", { name: "Максим Волков" }),
      ).toBeVisible();

      await act(async () => {
        await queryClient.invalidateQueries({
          queryKey:
            getConversationsControllerFindDirectMessagesQueryKey(orbitalId),
        });
      });

      expect(
        await screen.findByText("Не удалось загрузить переписки"),
      ).toBeVisible();

      await user.click(screen.getByRole("button", { name: "Повторить" }));

      expect(await screen.findByText("Загрузка переписок")).toBeInTheDocument();

      expect(
        screen.queryByRole("button", { name: "Повторить" }),
      ).not.toBeInTheDocument();

      releaseResponse();

      expect(
        await screen.findByRole("link", { name: "Максим Волков" }),
      ).toBeVisible();

      expect(attempts).toBe(3);
    } finally {
      releaseResponse();
    }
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

  it("скрывает личные переписки после истечения сессии", async () => {
    mockApi();

    server.use(
      http.get(`${API_URL}/api/workspaces/:id/direct-messages`, () =>
        HttpResponse.json(directMessages),
      ),
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <WorkspaceSidebar workspaceId={orbitalId} />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByRole("link", { name: "Максим Волков" }),
    ).toBeVisible();

    server.use(
      http.get(
        `${API_URL}/api/auth/me`,
        () => new HttpResponse(null, { status: 401 }),
      ),
    );

    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: sessionQueryKey,
      });
    });

    await waitFor(() => {
      expect(screen.queryByText("Личные сообщения")).not.toBeInTheDocument();

      expect(
        screen.queryByRole("link", { name: "Максим Волков" }),
      ).not.toBeInTheDocument();
    });
  });

  it("загружает участников только при открытии диалога и исключает текущего пользователя", async () => {
    const user = userEvent.setup();

    mockApi();

    const membersRequest = vi.fn();

    server.use(
      http.get(`${API_URL}/api/workspaces/:id/members`, ({ params }) => {
        membersRequest(params.id);

        return HttpResponse.json(workspaceMembers);
      }),
    );

    renderSidebar();

    expect(await screen.findByText("Пока нет переписок")).toBeVisible();
    expect(membersRequest).not.toHaveBeenCalled();

    const dialog = await openDirectMessageDialog(user);

    expect(
      await within(dialog).findByRole("button", {
        name: "Максим Волков",
      }),
    ).toBeVisible();

    expect(
      within(dialog).getByRole("button", {
        name: "Елена Орлова",
      }),
    ).toBeVisible();

    expect(within(dialog).queryByText("Анна Смирнова")).not.toBeInTheDocument();

    expect(
      within(dialog).queryByText("maxim@orbital.team"),
    ).not.toBeInTheDocument();

    expect(within(dialog).getByText("МВ")).toBeVisible();

    expect(membersRequest).toHaveBeenCalledWith(orbitalId);
  });

  it("фильтрует участников по имени без учёта регистра", async () => {
    const user = userEvent.setup();

    mockApi();
    renderSidebar();

    const dialog = await openDirectMessageDialog(user);

    await within(dialog).findByRole("button", {
      name: "Максим Волков",
    });

    const search = within(dialog).getByRole("searchbox", {
      name: "Поиск собеседника",
    });

    await user.type(search, "ВОЛКОВ");

    expect(
      within(dialog).getByRole("button", {
        name: "Максим Волков",
      }),
    ).toBeVisible();

    expect(
      within(dialog).queryByRole("button", {
        name: "Елена Орлова",
      }),
    ).not.toBeInTheDocument();

    await user.clear(search);
    await user.type(search, "Несуществующее имя");

    expect(within(dialog).getByText("Никого не найдено")).toBeVisible();
  });

  it("показывает пустое состояние, если в пространстве только текущий пользователь", async () => {
    const user = userEvent.setup();

    mockApi();

    server.use(
      http.get(`${API_URL}/api/workspaces/:id/members`, () =>
        HttpResponse.json([workspaceMembers[0]]),
      ),
    );

    renderSidebar();

    const dialog = await openDirectMessageDialog(user);

    expect(
      await within(dialog).findByText("Нет доступных собеседников"),
    ).toBeVisible();

    expect(
      within(dialog).queryByText("Никого не найдено"),
    ).not.toBeInTheDocument();
  });

  it.each(["Отмена", "Close", "Escape"])(
    "закрывает диалог через %s и очищает поиск при повторном открытии",
    async (closeAction) => {
      const user = userEvent.setup();

      mockApi();
      renderSidebar();

      const dialog = await openDirectMessageDialog(user);

      await within(dialog).findByRole("button", {
        name: "Максим Волков",
      });

      await user.type(
        within(dialog).getByRole("searchbox", {
          name: "Поиск собеседника",
        }),
        "Максим",
      );

      if (closeAction === "Escape") {
        await user.keyboard("{Escape}");
      } else {
        await user.click(
          within(dialog).getByRole("button", {
            name: closeAction,
          }),
        );
      }

      await waitFor(() => {
        expect(
          screen.queryByRole("dialog", {
            name: "Новое личное сообщение",
          }),
        ).not.toBeInTheDocument();
      });

      const reopenedDialog = await openDirectMessageDialog(user);

      expect(
        within(reopenedDialog).getByRole("searchbox", {
          name: "Поиск собеседника",
        }),
      ).toHaveValue("");
    },
  );

  it("повторяет загрузку участников после ошибки", async () => {
    const user = userEvent.setup();

    mockApi();

    let attempts = 0;
    let releaseResponse = () => {};

    const responseGate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });

    server.use(
      http.get(`${API_URL}/api/workspaces/:id/members`, async () => {
        attempts++;

        if (attempts === 1) {
          return new HttpResponse(null, { status: 500 });
        }

        await responseGate;

        return HttpResponse.json(workspaceMembers);
      }),
    );

    renderSidebar();

    const dialog = await openDirectMessageDialog(user);

    try {
      expect(
        await within(dialog).findByText("Не удалось загрузить участников"),
      ).toBeVisible();

      await user.click(
        within(dialog).getByRole("button", {
          name: "Повторить",
        }),
      );

      expect(
        await within(dialog).findByText("Загрузка участников..."),
      ).toBeVisible();

      expect(
        within(dialog).queryByRole("button", {
          name: "Повторить",
        }),
      ).not.toBeInTheDocument();

      releaseResponse();

      expect(
        await within(dialog).findByRole("button", {
          name: "Максим Волков",
        }),
      ).toBeVisible();

      expect(attempts).toBe(2);
    } finally {
      releaseResponse();
    }
  });

  it("открывает переписку и обновляет список после успешной мутации", async () => {
    const user = userEvent.setup();

    mockApi();

    let conversationCreated = false;
    const openRequest = vi.fn();

    server.use(
      http.get(`${API_URL}/api/workspaces/:id/direct-messages`, () =>
        HttpResponse.json(conversationCreated ? [directMessages[0]] : []),
      ),

      http.post(
        `${API_URL}/api/workspaces/:id/direct-messages`,
        async ({ request, params }) => {
          openRequest(params.id, await request.json());

          conversationCreated = true;

          return HttpResponse.json(directMessages[0], {
            status: 200,
          });
        },
      ),
    );

    renderSidebar();

    expect(await screen.findByText("Пока нет переписок")).toBeVisible();

    const dialog = await openDirectMessageDialog(user);

    await user.click(
      await within(dialog).findByRole("button", {
        name: "Максим Волков",
      }),
    );

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith(
        ROUTES.workspaceDirectMessage(orbitalId, directMessages[0].id),
      );
    });

    expect(openRequest).toHaveBeenCalledWith(orbitalId, {
      userId: directMessages[0].otherUser.id,
    });

    expect(openRequest).toHaveBeenCalledTimes(1);

    expect(
      await screen.findByRole("link", {
        name: "Максим Волков",
      }),
    ).toBeVisible();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("Пока нет переписок")).not.toBeInTheDocument();
  });

  it("блокирует закрытие во время мутации и позволяет повторить запрос после ошибки", async () => {
    const user = userEvent.setup();

    mockApi();

    let attempts = 0;
    let releaseResponse = () => {};

    const responseGate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });

    server.use(
      http.post(`${API_URL}/api/workspaces/:id/direct-messages`, async () => {
        attempts++;

        if (attempts === 1) {
          await responseGate;

          return new HttpResponse(null, { status: 500 });
        }

        return HttpResponse.json(directMessages[0], {
          status: 200,
        });
      }),
    );

    renderSidebar();

    const dialog = await openDirectMessageDialog(user);

    try {
      await user.click(
        await within(dialog).findByRole("button", {
          name: "Максим Волков",
        }),
      );

      expect(
        await within(dialog).findByText("Открываем переписку..."),
      ).toBeVisible();

      expect(
        within(dialog).getByRole("button", {
          name: "Максим Волков",
        }),
      ).toBeDisabled();

      expect(
        within(dialog).getByRole("button", {
          name: "Отмена",
        }),
      ).toBeDisabled();

      expect(
        within(dialog).getByRole("button", {
          name: "Close",
        }),
      ).toBeDisabled();

      await user.keyboard("{Escape}");

      expect(dialog).toBeVisible();

      releaseResponse();

      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        "Не удалось открыть переписку. Попробуйте ещё раз.",
      );

      expect(push).not.toHaveBeenCalled();

      const memberButton = within(dialog).getByRole("button", {
        name: "Максим Волков",
      });

      expect(memberButton).toBeEnabled();

      expect(
        within(dialog).getByRole("button", {
          name: "Отмена",
        }),
      ).toBeEnabled();

      await user.click(memberButton);

      await waitFor(() => {
        expect(push).toHaveBeenCalledWith(
          ROUTES.workspaceDirectMessage(orbitalId, directMessages[0].id),
        );
      });

      expect(attempts).toBe(2);
    } finally {
      releaseResponse();
    }
  });

  it("закрывает выдвижной сайдбар только после успешного открытия переписки", async () => {
    const user = userEvent.setup();

    mockApi();

    server.use(
      http.post(`${API_URL}/api/workspaces/:id/direct-messages`, () =>
        HttpResponse.json(directMessages[0], {
          status: 200,
        }),
      ),
    );

    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <SidebarMobile workspaceId={orbitalId} />
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Открыть меню" }));

    const dialog = await openDirectMessageDialog(user);

    await user.click(within(dialog).getByRole("button", { name: "Отмена" }));

    expect(
      await screen.findByRole("dialog", {
        name: "Меню пространства",
      }),
    ).toBeVisible();

    expect(push).not.toHaveBeenCalled();

    const reopenedDialog = await openDirectMessageDialog(user);

    await user.click(
      await within(reopenedDialog).findByRole("button", {
        name: "Максим Волков",
      }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", {
          name: "Меню пространства",
        }),
      ).not.toBeInTheDocument();

      expect(
        screen.queryByRole("dialog", {
          name: "Новое личное сообщение",
        }),
      ).not.toBeInTheDocument();
    });

    expect(push).toHaveBeenCalledWith(
      ROUTES.workspaceDirectMessage(orbitalId, directMessages[0].id),
    );
  });

  it("показывает участнику проекта (developer) ссылки Задачи и Создать задачу без GitHub", async () => {
    const tasksHref = `/${orbitalId}/projects/${PROJECT.id}/tasks`;
    const newTaskHref = `${tasksHref}/new`;

    mockApi();
    server.use(
      http.get(`${API_URL}/api/workspaces/:workspaceId/projects`, () =>
        HttpResponse.json([{ ...PROJECT, role: "developer" }]),
      ),
    );
    pathname = ROUTES.workspaceProject(orbitalId, PROJECT.id);
    renderSidebar();

    const tasksLink = await screen.findByRole("link", { name: "Задачи" });
    expect(tasksLink).toHaveAttribute("href", tasksHref);
    expect(
      screen.getByRole("link", { name: "Создать задачу" }),
    ).toHaveAttribute("href", newTaskHref);
    expect(screen.queryByRole("link", { name: "Доска задач" })).toBeNull();
    expect(screen.queryByRole("link", { name: "GitHub" })).toBeNull();
  });

  it("подсвечивает только Создать задачу на странице создания задачи, не подсвечивая Задачи и проект", async () => {
    const tasksHref = `/${orbitalId}/projects/${PROJECT.id}/tasks`;
    const newTaskHref = `${tasksHref}/new`;

    mockApi();
    server.use(
      http.get(`${API_URL}/api/workspaces/:workspaceId/projects`, () =>
        HttpResponse.json([{ ...PROJECT, role: "project_admin" }]),
      ),
    );
    pathname = newTaskHref;
    renderSidebar();

    const newTaskLink = await screen.findByRole("link", {
      name: "Создать задачу",
    });
    expect(newTaskLink).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Задачи" })).not.toHaveAttribute(
      "aria-current",
    );
    expect(
      screen.getByRole("link", { name: PROJECT.name }),
    ).not.toHaveAttribute("aria-current");
  });

  it("не показывает ссылки Задачи и Создать задачу для проекта с role null (не участник)", async () => {
    mockApi();
    server.use(
      http.get(`${API_URL}/api/workspaces/:workspaceId/projects`, () =>
        HttpResponse.json([{ ...PROJECT, role: null }]),
      ),
    );
    renderSidebar();

    await screen.findByRole("link", { name: PROJECT.name });
    await waitFor(() => {
      expect(
        screen.getByRole("link", { name: PROJECT.name }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Задачи" })).toBeNull();
      expect(screen.queryByRole("link", { name: "Создать задачу" })).toBeNull();
      expect(screen.queryByRole("link", { name: "GitHub" })).toBeNull();
    });
  });
});
