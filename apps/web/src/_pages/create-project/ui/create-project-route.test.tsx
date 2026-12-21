import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { PAGE_TITLE } from "../model/create-project-form";
import { CreateProjectRoute } from "./create-project-route";

const workspaceId = "6f1c1c3e-0000-4000-8000-000000000001";
const creatorId = "6f1c1c3e-0000-4000-8000-000000000002";

vi.mock("next/navigation", () => ({
  useParams: () => ({ workspaceId }),
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
  usePathname: () => "/",
}));

const { toastSuccess, toastError } = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

async function renderRoute() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
  });
  const element = await CreateProjectRoute({
    params: Promise.resolve({ workspaceId }),
  });

  return render(
    <QueryClientProvider client={queryClient}>{element}</QueryClientProvider>,
  );
}

beforeEach(() => {
  toastSuccess.mockClear();
  toastError.mockClear();
});

describe("CreateProjectRoute", () => {
  it("не монтирует страницу создания проекта участнику и показывает 403", async () => {
    let workspaceRequests = 0;
    let authRequests = 0;
    let membersRequests = 0;
    let projectsRequests = 0;

    server.use(
      http.get(`${API_URL}/api/workspaces/${workspaceId}`, () => {
        workspaceRequests += 1;

        return HttpResponse.json({
          id: workspaceId,
          name: "Orbital",
          role: "member",
        });
      }),
      http.get(`${API_URL}/api/auth/me`, () => {
        authRequests += 1;

        return HttpResponse.json({
          id: creatorId,
          name: "Анна Смирнова",
          email: "anna@orbital.team",
        });
      }),
      http.get(`${API_URL}/api/workspaces/${workspaceId}/members`, () => {
        membersRequests += 1;

        return HttpResponse.json([]);
      }),
      http.get(`${API_URL}/api/workspaces/${workspaceId}/projects`, () => {
        projectsRequests += 1;

        return HttpResponse.json([]);
      }),
    );

    const { container } = await renderRoute();

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Доступ запрещён",
      }),
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", { level: 1, name: PAGE_TITLE }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Создать проект/ }),
    ).not.toBeInTheDocument();
    expect(container.querySelector("form")).toBeNull();
    expect(workspaceRequests).toBe(1);
    expect(authRequests).toBe(0);
    expect(membersRequests).toBe(0);
    expect(projectsRequests).toBe(0);
  });

  it("разрешает владельцу страницу создания проекта и переиспользует загруженную роль", async () => {
    let workspaceRequests = 0;

    server.use(
      http.get(`${API_URL}/api/workspaces/${workspaceId}`, () => {
        workspaceRequests += 1;

        return HttpResponse.json({
          id: workspaceId,
          name: "Orbital",
          role: "owner",
        });
      }),
      http.get(`${API_URL}/api/auth/me`, () =>
        HttpResponse.json({
          id: creatorId,
          name: "Анна Смирнова",
          email: "anna@orbital.team",
        }),
      ),
      http.get(`${API_URL}/api/workspaces/${workspaceId}/members`, () =>
        HttpResponse.json([]),
      ),
    );

    await renderRoute();

    expect(
      await screen.findByRole("heading", { level: 1, name: PAGE_TITLE }),
    ).toBeVisible();
    expect(
      await screen.findByRole("button", { name: /Создать проект/ }),
    ).toBeVisible();
    expect(workspaceRequests).toBe(1);
  });
});
