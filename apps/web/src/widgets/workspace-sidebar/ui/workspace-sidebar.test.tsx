import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL, ROUTES } from "@/shared/config";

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

function renderSidebar(overview = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      {overview ? (
        <WorkspaceSidebar mode="overview" />
      ) : (
        <WorkspaceSidebar workspaceId={orbitalId} />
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
});
