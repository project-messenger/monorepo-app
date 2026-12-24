import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getWorkspacesControllerFindOneQueryKey } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL, ROUTES } from "@/shared/config";

import { PAGE_TITLE } from "../model/create-project-form";
import { readProjectDraft } from "../model/project-draft-storage";
import { CreateProjectRoute } from "./create-project-route";

const workspaceId = "6f1c1c3e-0000-4000-8000-000000000001";
const creatorId = "6f1c1c3e-0000-4000-8000-000000000002";

const { replaceMock } = vi.hoisted(() => ({
  replaceMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ workspaceId }),
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: replaceMock }),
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

  return {
    ...render(
      <QueryClientProvider client={queryClient}>{element}</QueryClientProvider>,
    ),
    queryClient,
  };
}

beforeEach(() => {
  toastSuccess.mockClear();
  toastError.mockClear();
  replaceMock.mockClear();
  window.sessionStorage.clear();
});

describe("CreateProjectRoute", () => {
  it("не монтирует страницу создания проекта участнику и перенаправляет на /403", async () => {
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

    await waitFor(() =>
      expect(replaceMock).toHaveBeenCalledWith(ROUTES.ACCESS_DENIED),
    );
    expect(replaceMock).toHaveBeenCalledTimes(1);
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
    expect(replaceMock).not.toHaveBeenCalled();
    expect(workspaceRequests).toBe(1);
  });

  it("сохраняет черновик при отзыве роли и восстанавливает после возврата", async () => {
    let role: "admin" | "member" = "admin";

    server.use(
      http.get(`${API_URL}/api/workspaces/${workspaceId}`, () =>
        HttpResponse.json({
          id: workspaceId,
          name: "Orbital",
          role,
        }),
      ),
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

    const { queryClient } = await renderRoute();
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText("Ключ проекта"), "SITE");
    await user.type(await screen.findByLabelText("Название проекта"), "Проект");

    await waitFor(() =>
      expect(readProjectDraft(creatorId, workspaceId)).toMatchObject({
        key: "SITE",
        name: "Проект",
      }),
    );

    role = "member";
    await queryClient.refetchQueries({
      queryKey: getWorkspacesControllerFindOneQueryKey(workspaceId),
    });

    await waitFor(() =>
      expect(replaceMock).toHaveBeenCalledWith(ROUTES.ACCESS_DENIED),
    );
    expect(screen.queryByLabelText("Ключ проекта")).not.toBeInTheDocument();

    role = "admin";
    await queryClient.refetchQueries({
      queryKey: getWorkspacesControllerFindOneQueryKey(workspaceId),
    });

    await waitFor(() => {
      expect(screen.getByLabelText("Ключ проекта")).toHaveValue("SITE");
      expect(screen.getByLabelText("Название проекта")).toHaveValue("Проект");
    });
  });
});
