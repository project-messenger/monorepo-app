import type { ReactNode } from "react";
import { useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { delay, http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ERROR_TEXT } from "../../config/guard-messages";
import { PermissionGuard } from "./permission-guard";
import { ApiError, getWorkspacesControllerFindOneQueryKey } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL, ROUTES } from "@/shared/config";

const WORKSPACE_A = "6f1c1c3e-0000-4000-8000-000000000001";
const WORKSPACE_B = "6f1c1c3e-0000-4000-8000-000000000002";
const PROTECTED_TEXT = "защищённый контент";

let workspaceId = WORKSPACE_A;

const { replaceMock } = vi.hoisted(() => ({ replaceMock: vi.fn() }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ workspaceId }),
  useRouter: () => ({ replace: replaceMock }),
}));

const ALLOWED_ROLES = ["owner", "admin"] as const;

function createQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

function workspaceUrl(id: string) {
  return `${API_URL}/api/workspaces/${id}`;
}

function mockWorkspace(id: string, role: "owner" | "admin" | "member") {
  server.use(
    http.get(workspaceUrl(id), () =>
      HttpResponse.json({ id, name: "Orbital", role }),
    ),
  );
}

function deferredWorkspaceResponse(status: number, message: string) {
  let releaseResponse!: () => void;
  let notifyStarted!: () => void;
  const responseGate = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  const started = new Promise<void>((resolve) => {
    notifyStarted = resolve;
  });

  server.use(
    http.get(workspaceUrl(WORKSPACE_A), async () => {
      notifyStarted();
      await responseGate;
      return HttpResponse.json({ statusCode: status, message }, { status });
    }),
  );

  return { releaseResponse, started };
}

function deferredWorkspaceSuccess(role: "owner" | "admin" | "member") {
  let releaseResponse!: () => void;
  let notifyStarted!: () => void;
  const responseGate = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  const started = new Promise<void>((resolve) => {
    notifyStarted = resolve;
  });

  server.use(
    http.get(workspaceUrl(WORKSPACE_A), async () => {
      notifyStarted();
      await responseGate;
      return HttpResponse.json({ id: WORKSPACE_A, name: "Orbital", role });
    }),
  );

  return { releaseResponse, started };
}

function guardTree(queryClient: QueryClient, children: ReactNode) {
  return (
    <QueryClientProvider client={queryClient}>
      <PermissionGuard allowedRoles={ALLOWED_ROLES}>{children}</PermissionGuard>
    </QueryClientProvider>
  );
}

function renderGuard(
  children: ReactNode = <p>{PROTECTED_TEXT}</p>,
  queryClient: QueryClient = createQueryClient(),
) {
  return { queryClient, ...render(guardTree(queryClient, children)) };
}

function expectLoader() {
  const status = screen.getByRole("status", { name: "Загрузка" });
  expect(status).toHaveAttribute("data-slot", "loader");
  expect(status.querySelectorAll('[data-slot="loader-square"]')).toHaveLength(
    7,
  );
}

function ProtectedContent({ onMount }: { onMount: () => void }) {
  useEffect(() => {
    onMount();
  }, [onMount]);

  return <p>{PROTECTED_TEXT}</p>;
}

beforeEach(() => {
  workspaceId = WORKSPACE_A;
  replaceMock.mockClear();
});

describe("PermissionGuard", () => {
  it("показывает загрузку, пока роль не загружена", () => {
    server.use(
      http.get(workspaceUrl(WORKSPACE_A), () => new Promise(() => {})),
    );

    renderGuard();

    expectLoader();
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it.each(["owner", "admin"] as const)(
    "разрешает доступ роли %s",
    async (role) => {
      mockWorkspace(WORKSPACE_A, role);

      renderGuard();

      expect(await screen.findByText(PROTECTED_TEXT)).toBeVisible();
    },
  );

  it("перенаправляет участника на страницу 403 и не монтирует защищённый контент", async () => {
    const protectedEffect = vi.fn();
    mockWorkspace(WORKSPACE_A, "member");

    renderGuard(<ProtectedContent onMount={protectedEffect} />);

    await waitFor(() =>
      expect(replaceMock).toHaveBeenCalledWith(ROUTES.ACCESS_DENIED),
    );
    expect(replaceMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).not.toHaveBeenCalled();
  });

  it("показывает ошибку, если роль не загрузилась", async () => {
    server.use(
      http.get(workspaceUrl(WORKSPACE_A), () =>
        HttpResponse.json(
          { statusCode: 500, message: "Server error" },
          { status: 500 },
        ),
      ),
    );

    renderGuard();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(ERROR_TEXT);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
  });

  it("переключается на загрузку и запрет при смене пространства", async () => {
    let releaseWorkspaceB!: () => void;
    let notifyWorkspaceBStarted!: () => void;
    const workspaceBResponse = new Promise<void>((resolve) => {
      releaseWorkspaceB = resolve;
    });
    const workspaceBStarted = new Promise<void>((resolve) => {
      notifyWorkspaceBStarted = resolve;
    });

    server.use(
      http.get(workspaceUrl(WORKSPACE_A), () =>
        HttpResponse.json({ id: WORKSPACE_A, name: "Orbital", role: "owner" }),
      ),
      http.get(workspaceUrl(WORKSPACE_B), async () => {
        notifyWorkspaceBStarted();
        await workspaceBResponse;
        return HttpResponse.json({
          id: WORKSPACE_B,
          name: "Orbital",
          role: "member",
        });
      }),
    );

    const { queryClient, rerender } = renderGuard();
    expect(await screen.findByText(PROTECTED_TEXT)).toBeVisible();

    workspaceId = WORKSPACE_B;
    rerender(guardTree(queryClient, <p>{PROTECTED_TEXT}</p>));

    await workspaceBStarted;
    expectLoader();
    expect(replaceMock).not.toHaveBeenCalled();
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();

    releaseWorkspaceB();

    await waitFor(() =>
      expect(replaceMock).toHaveBeenCalledWith(ROUTES.ACCESS_DENIED),
    );
    expect(replaceMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
  });

  it("показывает ошибку и не монтирует страницу при 500 первоначальной проверки по кэшу", async () => {
    const protectedEffect = vi.fn();
    const { releaseResponse, started } = deferredWorkspaceResponse(
      500,
      "Server error",
    );
    const queryClient = createQueryClient();
    queryClient.setQueryData(
      getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
      { id: WORKSPACE_A, name: "Orbital", role: "owner" },
    );

    renderGuard(<ProtectedContent onMount={protectedEffect} />, queryClient);

    await started;
    expectLoader();
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();

    releaseResponse();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(ERROR_TEXT);

    const queryState = queryClient.getQueryState(
      getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
    );
    expect(queryState?.status).toBe("error");
    expect(queryState?.data).toMatchObject({ id: WORKSPACE_A, role: "owner" });
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("не сохраняет доступ по кэшированной роли при 403 первоначальной проверки", async () => {
    const protectedEffect = vi.fn();
    const { releaseResponse, started } = deferredWorkspaceResponse(
      403,
      "Forbidden",
    );
    const queryClient = createQueryClient();
    queryClient.setQueryData(
      getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
      { id: WORKSPACE_A, name: "Orbital", role: "owner" },
    );

    renderGuard(<ProtectedContent onMount={protectedEffect} />, queryClient);

    await started;
    expectLoader();
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();

    releaseResponse();

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith(ROUTES.ACCESS_DENIED);
    });
    expect(replaceMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).not.toHaveBeenCalled();
  });

  it("не сохраняет доступ по кэшированной роли при 401 первоначальной проверки", async () => {
    const protectedEffect = vi.fn();
    const { releaseResponse, started } = deferredWorkspaceResponse(
      401,
      "Unauthorized",
    );
    const queryClient = createQueryClient();
    queryClient.setQueryData(
      getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
      { id: WORKSPACE_A, name: "Orbital", role: "owner" },
    );

    renderGuard(<ProtectedContent onMount={protectedEffect} />, queryClient);

    await started;
    expectLoader();
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();

    releaseResponse();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(ERROR_TEXT);
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("не сохраняет доступ по кэшированной роли при 404 первоначальной проверки", async () => {
    const protectedEffect = vi.fn();
    const { releaseResponse, started } = deferredWorkspaceResponse(
      404,
      "Not Found",
    );
    const queryClient = createQueryClient();
    queryClient.setQueryData(
      getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
      { id: WORKSPACE_A, name: "Orbital", role: "owner" },
    );

    renderGuard(<ProtectedContent onMount={protectedEffect} />, queryClient);

    await started;
    expectLoader();
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();

    releaseResponse();

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith(ROUTES.ACCESS_DENIED);
    });
    expect(replaceMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).not.toHaveBeenCalled();
  });

  it("показывает ошибку вместо сохранения доступа при прочих не-временных 4xx первоначальной проверки", async () => {
    const protectedEffect = vi.fn();
    const { releaseResponse, started } = deferredWorkspaceResponse(410, "Gone");
    const queryClient = createQueryClient();
    queryClient.setQueryData(
      getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
      { id: WORKSPACE_A, name: "Orbital", role: "owner" },
    );

    renderGuard(<ProtectedContent onMount={protectedEffect} />, queryClient);

    await started;
    expectLoader();
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();

    releaseResponse();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(ERROR_TEXT);
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("показывает ошибку и не монтирует страницу при 429 первоначальной проверки по кэшу", async () => {
    const protectedEffect = vi.fn();
    const { releaseResponse, started } = deferredWorkspaceResponse(
      429,
      "Too Many Requests",
    );
    const queryClient = createQueryClient();
    queryClient.setQueryData(
      getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
      { id: WORKSPACE_A, name: "Orbital", role: "owner" },
    );

    renderGuard(<ProtectedContent onMount={protectedEffect} />, queryClient);

    await started;
    expectLoader();
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();

    releaseResponse();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(ERROR_TEXT);

    const queryState = queryClient.getQueryState(
      getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
    );
    expect(queryState?.status).toBe("error");
    expect(queryState?.data).toMatchObject({ id: WORKSPACE_A, role: "owner" });
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("перепроверяет устаревшую закэшированную роль перед запретом", async () => {
    mockWorkspace(WORKSPACE_A, "owner");
    const queryClient = createQueryClient();
    queryClient.setQueryData(
      getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
      { id: WORKSPACE_A, name: "Orbital", role: "member" },
    );

    renderGuard(<p>{PROTECTED_TEXT}</p>, queryClient);

    expectLoader();
    expect(await screen.findByText(PROTECTED_TEXT)).toBeVisible();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("ждёт уже идущую перепроверку недостаточной роли перед запретом", async () => {
    let releaseGate!: () => void;
    let notifyStarted!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const started = new Promise<void>((resolve) => {
      notifyStarted = resolve;
    });

    const queryClient = createQueryClient();
    queryClient.setQueryData(
      getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
      { id: WORKSPACE_A, name: "Orbital", role: "member" },
    );

    const refreshPromise = queryClient.fetchQuery({
      queryKey: getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
      queryFn: async () => {
        notifyStarted();
        await gate;
        return { id: WORKSPACE_A, name: "Orbital", role: "owner" };
      },
    });

    await started;

    renderGuard(<p>{PROTECTED_TEXT}</p>, queryClient);

    expectLoader();
    expect(replaceMock).not.toHaveBeenCalled();

    releaseGate();
    await refreshPromise;

    expect(await screen.findByText(PROTECTED_TEXT)).toBeVisible();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("показывает ошибку вместо 403 при ошибке перепроверки недостаточной роли", async () => {
    server.use(
      http.get(workspaceUrl(WORKSPACE_A), () =>
        HttpResponse.json(
          { statusCode: 500, message: "Server error" },
          { status: 500 },
        ),
      ),
    );
    const queryClient = createQueryClient();
    queryClient.setQueryData(
      getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
      { id: WORKSPACE_A, name: "Orbital", role: "member" },
    );

    renderGuard(<p>{PROTECTED_TEXT}</p>, queryClient);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(ERROR_TEXT);
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("показывает загрузку, а не старую ошибку, пока свежая перепроверка недостаточной роли ещё идёт", async () => {
    const queryClient = createQueryClient();
    queryClient.setQueryData(
      getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
      { id: WORKSPACE_A, name: "Orbital", role: "member" },
    );

    server.use(
      http.get(workspaceUrl(WORKSPACE_A), () =>
        HttpResponse.json(
          { statusCode: 500, message: "Server error" },
          { status: 500 },
        ),
      ),
    );

    const first = renderGuard(<p>{PROTECTED_TEXT}</p>, queryClient);
    await screen.findByRole("alert");
    first.unmount();

    server.use(
      http.get(workspaceUrl(WORKSPACE_A), async () => {
        await delay(100);
        return HttpResponse.json(
          { statusCode: 500, message: "Server error" },
          { status: 500 },
        );
      }),
    );

    renderGuard(<p>{PROTECTED_TEXT}</p>, queryClient);

    expect(
      screen.getByRole("status", { name: "Загрузка" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(ERROR_TEXT);
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("не монтирует защищённую страницу по кэшированной роли, если на сервере роль уже недостаточна", async () => {
    const protectedEffect = vi.fn();
    const { releaseResponse, started } = deferredWorkspaceSuccess("member");
    const queryClient = createQueryClient();
    queryClient.setQueryData(
      getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
      { id: WORKSPACE_A, name: "Orbital", role: "owner" },
    );

    renderGuard(<ProtectedContent onMount={protectedEffect} />, queryClient);

    await started;
    expectLoader();
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();

    releaseResponse();

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith(ROUTES.ACCESS_DENIED);
    });
    expect(replaceMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("монтирует защищённую страницу после свежей проверки достаточной кэшированной роли", async () => {
    const protectedEffect = vi.fn();
    const { releaseResponse, started } = deferredWorkspaceSuccess("owner");
    const queryClient = createQueryClient();
    queryClient.setQueryData(
      getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
      { id: WORKSPACE_A, name: "Orbital", role: "owner" },
    );

    renderGuard(<ProtectedContent onMount={protectedEffect} />, queryClient);

    await started;
    expectLoader();
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).not.toHaveBeenCalled();

    releaseResponse();

    expect(await screen.findByText(PROTECTED_TEXT)).toBeVisible();
    expect(protectedEffect).toHaveBeenCalledTimes(1);
    expect(replaceMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each([500, 429] as const)(
    "сохраняет доступ при фоновой ошибке %i уже открытой страницы",
    async (status) => {
      const protectedEffect = vi.fn();
      mockWorkspace(WORKSPACE_A, "owner");
      const { queryClient } = renderGuard(
        <ProtectedContent onMount={protectedEffect} />,
      );

      expect(await screen.findByText(PROTECTED_TEXT)).toBeVisible();
      expect(protectedEffect).toHaveBeenCalledTimes(1);

      server.use(
        http.get(workspaceUrl(WORKSPACE_A), () =>
          HttpResponse.json(
            { statusCode: status, message: "Error" },
            { status },
          ),
        ),
      );

      await act(async () => {
        await queryClient.refetchQueries({
          queryKey: getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
        });
      });

      const queryState = queryClient.getQueryState(
        getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
      );
      expect(queryState?.status).toBe("error");
      expect(queryState?.data).toMatchObject({
        id: WORKSPACE_A,
        role: "owner",
      });
      expect(screen.getByText(PROTECTED_TEXT)).toBeVisible();
      expect(protectedEffect).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(replaceMock).not.toHaveBeenCalled();
    },
  );

  it.each([403, 404] as const)(
    "перенаправляет на 403 при фоновой ошибке %i уже открытой страницы",
    async (status) => {
      const protectedEffect = vi.fn();
      mockWorkspace(WORKSPACE_A, "owner");
      const { queryClient } = renderGuard(
        <ProtectedContent onMount={protectedEffect} />,
      );

      expect(await screen.findByText(PROTECTED_TEXT)).toBeVisible();
      expect(protectedEffect).toHaveBeenCalledTimes(1);

      server.use(
        http.get(workspaceUrl(WORKSPACE_A), () =>
          HttpResponse.json(
            { statusCode: status, message: "Error" },
            { status },
          ),
        ),
      );

      await act(async () => {
        await queryClient.refetchQueries({
          queryKey: getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
        });
      });

      await waitFor(() =>
        expect(replaceMock).toHaveBeenCalledWith(ROUTES.ACCESS_DENIED),
      );
      expect(replaceMock).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
      expect(protectedEffect).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  it("показывает ошибку и размонтирует контент при фоновой 401 уже открытой страницы", async () => {
    const protectedEffect = vi.fn();
    mockWorkspace(WORKSPACE_A, "owner");
    const { queryClient } = renderGuard(
      <ProtectedContent onMount={protectedEffect} />,
    );

    expect(await screen.findByText(PROTECTED_TEXT)).toBeVisible();
    expect(protectedEffect).toHaveBeenCalledTimes(1);

    server.use(
      http.get(workspaceUrl(WORKSPACE_A), () =>
        HttpResponse.json(
          { statusCode: 401, message: "Error" },
          { status: 401 },
        ),
      ),
    );

    await act(async () => {
      await queryClient.refetchQueries({
        queryKey: getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
      });
    });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(ERROR_TEXT);
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).toHaveBeenCalledTimes(1);
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it.each([401, 403] as const)(
    "не переоткрывает закрытую страницу при последующей временной ошибке после фоновой %i",
    async (firstStatus) => {
      const protectedEffect = vi.fn();
      mockWorkspace(WORKSPACE_A, "owner");
      const { queryClient } = renderGuard(
        <ProtectedContent onMount={protectedEffect} />,
      );

      expect(await screen.findByText(PROTECTED_TEXT)).toBeVisible();
      expect(protectedEffect).toHaveBeenCalledTimes(1);

      server.use(
        http.get(workspaceUrl(WORKSPACE_A), () =>
          HttpResponse.json(
            { statusCode: firstStatus, message: "Error" },
            { status: firstStatus },
          ),
        ),
      );

      await act(async () => {
        await queryClient.refetchQueries({
          queryKey: getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
        });
      });

      const firstQueryState = queryClient.getQueryState(
        getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
      );
      expect(firstQueryState?.status).toBe("error");
      expect(firstQueryState?.error).toBeInstanceOf(ApiError);
      expect(firstQueryState?.error).toMatchObject({ status: firstStatus });

      if (firstStatus === 401) {
        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent(ERROR_TEXT);
        expect(replaceMock).not.toHaveBeenCalled();
      } else {
        await waitFor(() =>
          expect(replaceMock).toHaveBeenCalledWith(ROUTES.ACCESS_DENIED),
        );
      }
      expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
      expect(protectedEffect).toHaveBeenCalledTimes(1);

      for (const status of [500, 429] as const) {
        server.use(
          http.get(workspaceUrl(WORKSPACE_A), () =>
            HttpResponse.json(
              { statusCode: status, message: "Error" },
              { status },
            ),
          ),
        );

        await act(async () => {
          await queryClient.refetchQueries({
            queryKey: getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
          });
        });

        const queryState = queryClient.getQueryState(
          getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
        );
        expect(queryState?.status).toBe("error");
        expect(queryState?.error).toBeInstanceOf(ApiError);
        expect(queryState?.error).toMatchObject({ status });
        expect(queryState?.data).toMatchObject({ role: "owner" });
        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent(ERROR_TEXT);
        expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
        expect(protectedEffect).toHaveBeenCalledTimes(1);
        if (firstStatus === 401) {
          expect(replaceMock).not.toHaveBeenCalled();
        } else {
          expect(replaceMock).toHaveBeenCalledTimes(1);
        }
      }
    },
  );

  it("сохраняет доступ при фоновой сетевой ошибке уже открытой страницы", async () => {
    const protectedEffect = vi.fn();
    mockWorkspace(WORKSPACE_A, "owner");
    const { queryClient } = renderGuard(
      <ProtectedContent onMount={protectedEffect} />,
    );

    expect(await screen.findByText(PROTECTED_TEXT)).toBeVisible();
    expect(protectedEffect).toHaveBeenCalledTimes(1);

    server.use(http.get(workspaceUrl(WORKSPACE_A), () => HttpResponse.error()));

    await act(async () => {
      await queryClient.refetchQueries({
        queryKey: getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
      });
    });

    const queryState = queryClient.getQueryState(
      getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
    );
    expect(queryState?.status).toBe("error");
    expect(queryState?.error).toBeInstanceOf(Error);
    expect(queryState?.error).not.toBeInstanceOf(ApiError);
    expect(queryState?.data).toMatchObject({ role: "owner" });
    expect(screen.getByText(PROTECTED_TEXT)).toBeVisible();
    expect(protectedEffect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("показывает ошибку и не монтирует страницу при сетевой ошибке первоначальной проверки по кэшу", async () => {
    const protectedEffect = vi.fn();
    const queryClient = createQueryClient();
    queryClient.setQueryData(
      getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
      { id: WORKSPACE_A, name: "Orbital", role: "owner" },
    );
    server.use(http.get(workspaceUrl(WORKSPACE_A), () => HttpResponse.error()));

    renderGuard(<ProtectedContent onMount={protectedEffect} />, queryClient);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(ERROR_TEXT);
    const queryState = queryClient.getQueryState(
      getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
    );
    expect(queryState?.status).toBe("error");
    expect(queryState?.error).toBeInstanceOf(Error);
    expect(queryState?.error).not.toBeInstanceOf(ApiError);
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("повторно проверяет права при возврате в уже открытое пространство", async () => {
    let releaseWorkspaceB!: () => void;
    let notifyWorkspaceBStarted!: () => void;
    const workspaceBResponse = new Promise<void>((resolve) => {
      releaseWorkspaceB = resolve;
    });
    const workspaceBStarted = new Promise<void>((resolve) => {
      notifyWorkspaceBStarted = resolve;
    });

    mockWorkspace(WORKSPACE_A, "owner");
    const protectedEffect = vi.fn();
    const { queryClient, rerender } = renderGuard(
      <ProtectedContent onMount={protectedEffect} />,
    );

    expect(await screen.findByText(PROTECTED_TEXT)).toBeVisible();
    expect(protectedEffect).toHaveBeenCalledTimes(1);

    server.use(
      http.get(workspaceUrl(WORKSPACE_B), async () => {
        notifyWorkspaceBStarted();
        await workspaceBResponse;
        return HttpResponse.json({
          id: WORKSPACE_B,
          name: "Orbital",
          role: "owner",
        });
      }),
    );

    workspaceId = WORKSPACE_B;
    rerender(
      guardTree(queryClient, <ProtectedContent onMount={protectedEffect} />),
    );

    await workspaceBStarted;
    expectLoader();
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();

    server.use(
      http.get(workspaceUrl(WORKSPACE_A), () =>
        HttpResponse.json(
          { statusCode: 500, message: "Error" },
          { status: 500 },
        ),
      ),
    );

    workspaceId = WORKSPACE_A;
    rerender(
      guardTree(queryClient, <ProtectedContent onMount={protectedEffect} />),
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(ERROR_TEXT);
    const queryState = queryClient.getQueryState(
      getWorkspacesControllerFindOneQueryKey(WORKSPACE_A),
    );
    expect(queryState?.status).toBe("error");
    expect(queryState?.error).toBeInstanceOf(ApiError);
    expect(queryState?.error).toMatchObject({ status: 500 });
    expect(screen.queryByText(PROTECTED_TEXT)).not.toBeInTheDocument();
    expect(protectedEffect).toHaveBeenCalledTimes(1);
    expect(replaceMock).not.toHaveBeenCalled();

    releaseWorkspaceB();
  });
});
