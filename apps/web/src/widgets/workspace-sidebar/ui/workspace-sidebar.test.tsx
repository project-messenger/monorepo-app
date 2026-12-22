import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthGuard, AuthProvider } from "@/features/auth";
import { server } from "@/shared/api/mocks/node";
import { API_URL, ROUTES } from "@/shared/config";

import { WorkspaceSidebar } from "./workspace-sidebar";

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

const DM = {
  id: "6f1c1c3e-0000-4000-8000-000000000011",
  workspaceId: orbitalId,
  otherUser: {
    id: "6f1c1c3e-0000-4000-8000-000000000012",
    name: "Реальный собеседник",
    isMember: true,
  },
  lastChangeSeq: "1",
  lastMessageAt: "2026-12-14T10:00:00Z",
  createdAt: "2026-12-14T09:00:00Z",
};

const workspaces = [
  { id: orbitalId, name: "Orbital", role: "owner" },
  { id: studioId, name: "Studio", role: "member" },
];

const CHANNEL = {
  id: "6f1c1c3e-0000-4000-8000-000000000013",
  workspaceId: orbitalId,
  projectId: "6f1c1c3e-0000-4000-8000-000000000010",
  name: "Обсуждения",
  isPrivate: false,
  isMember: true,
  lastChangeSeq: "0",
  lastMessageAt: null,
  createdAt: "2026-12-22T10:00:00Z",
};

function projectChannelsPath(projectId: string) {
  return `${API_URL}/api/workspaces/${orbitalId}/projects/${projectId}/channels`;
}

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

beforeEach(() => {
  push.mockClear();
  replace.mockClear();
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

  it("показывает реальные проекты и личные сообщения из API", async () => {
    mockApi();
    server.use(
      http.get(`${API_URL}/api/workspaces/:workspaceId/projects`, () =>
        HttpResponse.json([PROJECT]),
      ),
      http.get(projectChannelsPath(PROJECT.id), () =>
        HttpResponse.json([CHANNEL]),
      ),
      http.get(`${API_URL}/api/workspaces/:workspaceId/direct-messages`, () =>
        HttpResponse.json([DM]),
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

    const channelLink = await screen.findByRole("link", {
      name: `# ${CHANNEL.name}`,
    });
    expect(channelLink).toHaveAttribute(
      "href",
      ROUTES.workspaceProjectChannel(orbitalId, PROJECT.id, CHANNEL.id),
    );
    expect(screen.getByRole("link", { name: "Доска задач" })).toHaveAttribute(
      "href",
      ROUTES.workspaceProjectBoard(orbitalId, PROJECT.id),
    );
    expect(
      screen.queryByRole("link", { name: "GitHub" }),
    ).not.toBeInTheDocument();

    const dmLink = await screen.findByRole("link", {
      name: DM.otherUser.name,
    });
    expect(dmLink).toHaveAttribute(
      "href",
      ROUTES.workspaceDirectMessage(orbitalId, DM.id),
    );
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
      http.get(projectChannelsPath(PROJECT.id), () =>
        HttpResponse.json([CHANNEL]),
      ),
      http.get(
        projectChannelsPath("6f1c1c3e-0000-4000-8000-000000000020"),
        () => HttpResponse.json([]),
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

  it("подсвечивает текущие пункты вложенного меню проекта", async () => {
    mockApi();
    const channels = [
      CHANNEL,
      {
        ...CHANNEL,
        id: "6f1c1c3e-0000-4000-8000-000000000014",
        name: "Релизы",
      },
    ];
    server.use(
      http.get(`${API_URL}/api/workspaces/:workspaceId/projects`, () =>
        HttpResponse.json([{ ...PROJECT, role: "project_admin" }]),
      ),
      http.get(projectChannelsPath(PROJECT.id), () =>
        HttpResponse.json(channels),
      ),
    );
    pathname = ROUTES.workspaceProjectChannel(
      orbitalId,
      PROJECT.id,
      CHANNEL.id,
    );
    const first = renderSidebar();

    const activeChannel = await screen.findByRole("link", {
      name: `# ${CHANNEL.name}`,
    });
    expect(activeChannel).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "# Релизы" })).not.toHaveAttribute(
      "aria-current",
    );
    first.unmount();

    pathname = ROUTES.workspaceProjectGithub(orbitalId, PROJECT.id);
    const second = renderSidebar();
    expect(await screen.findByRole("link", { name: "GitHub" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    second.unmount();

    pathname = ROUTES.workspaceProjectBoard(orbitalId, PROJECT.id);
    renderSidebar();
    expect(
      await screen.findByRole("link", { name: "Доска задач" }),
    ).toHaveAttribute("aria-current", "page");
  });

  it("показывает ошибку загрузки каналов проекта", async () => {
    mockApi();
    server.use(
      http.get(`${API_URL}/api/workspaces/:workspaceId/projects`, () =>
        HttpResponse.json([PROJECT]),
      ),
      http.get(projectChannelsPath(PROJECT.id), () =>
        HttpResponse.json({ message: "error" }, { status: 503 }),
      ),
    );
    renderSidebar();

    expect(
      await screen.findByText("Не удалось загрузить каналы"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Доска задач" }),
    ).toBeInTheDocument();
  });

  it("пустые списки: секция личных сообщений скрыта, моков нет", async () => {
    mockApi();
    renderSidebar();

    expect(await screen.findByText("Проекты")).toBeVisible();
    // Запросы параллельны: ждём, пока личные сообщения придут пустыми и
    // секция скроется (во время загрузки заголовок виден).
    await waitFor(() =>
      expect(screen.queryByText("Личные сообщения")).toBeNull(),
    );
    expect(
      screen.queryByText(/Моя работа|Веб-платформа|Максим Волков/),
    ).toBeNull();
  });

  it("ошибка API показывает «Не удалось загрузить» в обеих секциях", async () => {
    mockApi();
    server.use(
      http.get(`${API_URL}/api/workspaces/:workspaceId/projects`, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Server error" },
          { status: 500 },
        ),
      ),
      http.get(`${API_URL}/api/workspaces/:workspaceId/direct-messages`, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Server error" },
          { status: 500 },
        ),
      ),
    );
    renderSidebar();

    const errors = await screen.findAllByRole("alert");
    expect(errors).toHaveLength(2);
    for (const error of errors) {
      expect(error).toHaveTextContent("Не удалось загрузить");
    }
  });

  it("загрузка показывает «Загрузка…»", async () => {
    mockApi();
    server.use(
      http.get(`${API_URL}/api/workspaces/:workspaceId/projects`, async () => {
        await delay(10_000);
        return HttpResponse.json([]);
      }),
      http.get(
        `${API_URL}/api/workspaces/:workspaceId/direct-messages`,
        async () => {
          await delay(10_000);
          return HttpResponse.json([]);
        },
      ),
    );
    renderSidebar();

    const loading = await screen.findAllByRole("status");
    expect(loading).toHaveLength(2);
    for (const status of loading) {
      expect(status).toHaveTextContent("Загрузка…");
    }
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
});
