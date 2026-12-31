import { StrictMode } from "react";
import {
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthGuard } from "./auth-guard";
import { AuthProvider } from "../provider/auth-provider";
import { markLogoutRedirect } from "../../model/session/logout-redirect";
import {
  getSessionOwnerId,
  setSessionNeedsVerification,
  setSessionOwnerId,
} from "../../model/session/session-version";
import { sessionQueryKey } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL, ROUTES } from "@/shared/config";

const meUrl = `${API_URL}/api/auth/me`;
const workspacesUrl = `${API_URL}/api/workspaces`;

const user = {
  id: "6f1c1c3e-0000-4000-8000-000000000000",
  email: "you@company.ru",
  name: "Иван",
};
const otherUser = {
  id: "6f1c1c3e-0000-4000-8000-000000000099",
  email: "anna@company.ru",
  name: "Анна",
};

const replace = vi.fn();

let pathname = "/overview";
let searchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => pathname,
  useSearchParams: () => searchParams,
}));

function setup(
  mode: "protected" | "guest",
  options?: {
    session?: typeof user;
    strictMode?: boolean;
    fullHeight?: boolean;
    allowAuthenticatedOnPaths?: readonly string[];
  },
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  if (options?.session) {
    queryClient.setQueryData(sessionQueryKey, options.session);
    setSessionOwnerId(queryClient, options.session.id);
  }

  const tree = (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <AuthGuard
          mode={mode}
          fullHeight={options?.fullHeight}
          allowAuthenticatedOnPaths={options?.allowAuthenticatedOnPaths}
        >
          <p>контент</p>
        </AuthGuard>
      </AuthProvider>
    </QueryClientProvider>
  );

  return {
    queryClient,
    ...render(options?.strictMode ? <StrictMode>{tree}</StrictMode> : tree),
  };
}

beforeEach(() => {
  replace.mockClear();
  pathname = "/overview";
  searchParams = new URLSearchParams();
});

describe("AuthGuard", () => {
  it.each([
    ["reset password", `${ROUTES.RESET_PASSWORD}/`],
    ["forgot password", `${ROUTES.FORGOT_PASSWORD}/`],
  ])(
    "guest guard allows an authenticated user on the %s route with a trailing slash",
    (_name, routePath) => {
      pathname = routePath;
      setup("guest", {
        session: user,
        allowAuthenticatedOnPaths: [
          ROUTES.FORGOT_PASSWORD,
          ROUTES.RESET_PASSWORD,
        ],
      });

      expect(screen.getByText("контент")).toBeInTheDocument();
      expect(replace).not.toHaveBeenCalled();
    },
  );

  it("resets its redirect state after bypassing the reset route", async () => {
    server.use(http.get(meUrl, () => HttpResponse.json(user)));
    server.use(
      http.get(workspacesUrl, () =>
        HttpResponse.json([
          {
            id: "6f1c1c3e-1111-4111-8111-111111111111",
            name: "Ромашки",
            role: "member",
          },
        ]),
      ),
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(sessionQueryKey, user);

    const tree = (routePath: string, routeSearchParams: URLSearchParams) => {
      pathname = routePath;
      searchParams = routeSearchParams;
      return (
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <AuthGuard
              mode="guest"
              allowAuthenticatedOnPaths={[
                ROUTES.FORGOT_PASSWORD,
                ROUTES.RESET_PASSWORD,
              ]}
            >
              <p>контент</p>
            </AuthGuard>
          </AuthProvider>
        </QueryClientProvider>
      );
    };

    const { rerender } = render(
      tree("/login", new URLSearchParams({ returnTo: ROUTES.RESET_PASSWORD })),
    );
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(ROUTES.RESET_PASSWORD),
    );

    rerender(tree(ROUTES.RESET_PASSWORD, new URLSearchParams()));
    expect(screen.getByText("контент")).toBeInTheDocument();

    rerender(tree(ROUTES.FORGOT_PASSWORD, new URLSearchParams()));
    expect(screen.getByText("контент")).toBeInTheDocument();
    expect(replace).toHaveBeenCalledTimes(1);

    rerender(tree(ROUTES.LOGIN, new URLSearchParams()));
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        ROUTES.workspaceMembers("6f1c1c3e-1111-4111-8111-111111111111"),
      ),
    );
  });

  it("protected с гостем уводит на вход и не рендерит children", async () => {
    server.use(
      http.get(meUrl, () =>
        HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        ),
      ),
    );
    setup("protected");

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/login?returnTo=%2Foverview"),
    );
    expect(screen.queryByText("контент")).not.toBeInTheDocument();
  });

  it("protected без сессии кладёт текущий путь в returnTo", async () => {
    server.use(
      http.get(meUrl, () =>
        HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        ),
      ),
    );
    pathname = "/create-workspace";
    setup("protected");

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        "/login?returnTo=%2Fcreate-workspace",
      ),
    );
    expect(screen.queryByText("контент")).not.toBeInTheDocument();
  });

  it("protected без сессии сохраняет query-параметры в returnTo", async () => {
    server.use(
      http.get(meUrl, () =>
        HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        ),
      ),
    );
    pathname = "/workspace/projects/project";
    searchParams = new URLSearchParams({ tab: "board" });
    setup("protected");

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        "/login?returnTo=%2Fworkspace%2Fprojects%2Fproject%3Ftab%3Dboard",
      ),
    );
    expect(screen.queryByText("контент")).not.toBeInTheDocument();
  });

  it("protected после явного выхода уводит на чистый /login", async () => {
    server.use(
      http.get(meUrl, () =>
        HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        ),
      ),
    );
    const { queryClient } = setup("protected");
    markLogoutRedirect(queryClient);

    await waitFor(() => expect(replace).toHaveBeenCalledWith(ROUTES.LOGIN));
    expect(replace).not.toHaveBeenCalledWith("/login?returnTo=%2Foverview");
  });

  it("protected при потере сессии в StrictMode делает один переход", async () => {
    server.use(http.get(meUrl, () => HttpResponse.json(user)));
    const { queryClient } = setup("protected", {
      session: user,
      strictMode: true,
    });
    expect(await screen.findByText("контент")).toBeInTheDocument();

    act(() => queryClient.setQueryData(sessionQueryKey, null));

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/login?returnTo=%2Foverview"),
    );
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it("protected с сессией рендерит children и не переходит", async () => {
    server.use(http.get(meUrl, () => HttpResponse.json(user)));
    setup("protected");

    expect(await screen.findByText("контент")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("guest без сессии рендерит children и не переходит", async () => {
    server.use(
      http.get(meUrl, () =>
        HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        ),
      ),
    );
    setup("guest");

    expect(await screen.findByText("контент")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("guest с сессией и пространствами уводит в первое пространство", async () => {
    server.use(http.get(meUrl, () => HttpResponse.json(user)));
    server.use(
      http.get(workspacesUrl, () =>
        HttpResponse.json([
          {
            id: "6f1c1c3e-1111-4111-8111-111111111111",
            name: "Ромашки",
            role: "member",
          },
        ]),
      ),
    );
    setup("guest");

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        ROUTES.workspaceMembers("6f1c1c3e-1111-4111-8111-111111111111"),
      ),
    );
  });

  it("guest с сессией и returnTo уводит на returnTo, а не в первое пространство", async () => {
    server.use(http.get(meUrl, () => HttpResponse.json(user)));
    server.use(
      http.get(workspacesUrl, () =>
        HttpResponse.json([
          {
            id: "6f1c1c3e-1111-4111-8111-111111111111",
            name: "Ромашки",
            role: "member",
          },
        ]),
      ),
    );
    pathname = "/login";
    searchParams = new URLSearchParams({ returnTo: "/b/members" });
    setup("guest");

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/b/members"));
    expect(replace).not.toHaveBeenCalledWith(
      ROUTES.workspaceMembers("6f1c1c3e-1111-4111-8111-111111111111"),
    );
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it("guest с сессией, returnTo и StrictMode уводит на returnTo один раз", async () => {
    // В StrictMode эффект запускается и повторяется: флаг redirect должен
    // оставить переход только на returnTo и не дублировать его.
    server.use(http.get(meUrl, () => HttpResponse.json(user)));
    server.use(
      http.get(workspacesUrl, () =>
        HttpResponse.json([
          {
            id: "6f1c1c3e-1111-4111-8111-111111111111",
            name: "Ромашки",
            role: "member",
          },
        ]),
      ),
    );
    pathname = "/login";
    searchParams = new URLSearchParams({ returnTo: "/b/members" });
    setup("guest", { session: user, strictMode: true });

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/b/members"));
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalledWith(
      ROUTES.workspaceMembers("6f1c1c3e-1111-4111-8111-111111111111"),
    );
  });

  it.each(["https://evil.com", "/login", "//evil.com"])(
    "guest с сессией и невалидным returnTo (%s) уходит в первое пространство",
    async (returnTo) => {
      server.use(http.get(meUrl, () => HttpResponse.json(user)));
      server.use(
        http.get(workspacesUrl, () =>
          HttpResponse.json([
            {
              id: "6f1c1c3e-1111-4111-8111-111111111111",
              name: "Ромашки",
              role: "member",
            },
          ]),
        ),
      );
      pathname = "/login";
      searchParams = new URLSearchParams({ returnTo });
      setup("guest");

      await waitFor(() =>
        expect(replace).toHaveBeenCalledWith(
          ROUTES.workspaceMembers("6f1c1c3e-1111-4111-8111-111111111111"),
        ),
      );
      expect(replace).not.toHaveBeenCalledWith(returnTo);
    },
  );

  it("guest с уже решённой сессией до монтирования и StrictMode всё равно уходит в пространство", async () => {
    // Сессия уже в кэше до монтирования: эффект запускается с готовыми данными.
    // В StrictMode эффект один раз отменяется и повторяется — переход не должен
    // потеряться из-за флага redirect.
    server.use(
      http.get(workspacesUrl, () =>
        HttpResponse.json([
          {
            id: "6f1c1c3e-1111-4111-8111-111111111111",
            name: "Ромашки",
            role: "member",
          },
        ]),
      ),
    );
    setup("guest", { session: user, strictMode: true });

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        ROUTES.workspaceMembers("6f1c1c3e-1111-4111-8111-111111111111"),
      ),
    );
  });

  it("guest с сессией без пространств уходит на создание пространства", async () => {
    server.use(http.get(meUrl, () => HttpResponse.json(user)));
    server.use(http.get(workspacesUrl, () => HttpResponse.json([])));
    setup("guest");

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(ROUTES.CREATE_WORKSPACE),
    );
  });

  it("guest с ошибкой списка пространств всё равно уходит на обзор", async () => {
    server.use(http.get(meUrl, () => HttpResponse.json(user)));
    server.use(http.get(workspacesUrl, () => HttpResponse.error()));
    setup("guest");

    await waitFor(() => expect(replace).toHaveBeenCalledWith(ROUTES.OVERVIEW));
  });

  it("protected при ошибке сессии показывает ошибку и повторяет по кнопке", async () => {
    let status = 500;
    server.use(
      http.get(meUrl, () =>
        status === 500
          ? HttpResponse.json(
              { statusCode: 500, message: "Internal server error" },
              { status: 500 },
            )
          : HttpResponse.json(user),
      ),
    );
    setup("protected");

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("контент")).not.toBeInTheDocument();

    status = 200;
    await userEvent.click(screen.getByRole("button", { name: "Повторить" }));

    expect(await screen.findByText("контент")).toBeInTheDocument();
  });

  it("фоновая ошибка refetch при загруженной сессии не размонтирует контент", async () => {
    // Сессия уже в кэше до монтирования: guard рендерит children сразу.
    // Фоновый refetch падает с 500, но прошлое решение сохраняется (ошибка
    // показывается только когда данных сессии нет) — контент остаётся.
    server.use(
      http.get(meUrl, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal server error" },
          { status: 500 },
        ),
      ),
    );
    const { queryClient } = setup("protected", { session: user });

    expect(screen.getByText("контент")).toBeInTheDocument();

    await queryClient.refetchQueries({ queryKey: sessionQueryKey });

    expect(screen.getByText("контент")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(replace).not.toHaveBeenCalledWith("/login?returnTo=%2Foverview");
  });

  it("после неопределённой сессии очищает кэш владельца A до показа страницы владельцу B", async () => {
    let currentUser = user;
    server.use(http.get(meUrl, () => HttpResponse.json(currentUser)));

    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: Infinity },
      },
    });
    queryClient.setQueryData(sessionQueryKey, user);
    queryClient.setQueryData(["private-projects"], ["anna-private-project"]);
    let releasePrivateCancellation!: () => void;
    let markPrivateCancellationStarted!: () => void;
    const privateCancellationGate = new Promise<void>((resolve) => {
      releasePrivateCancellation = resolve;
    });
    const privateCancellationStarted = new Promise<void>((resolve) => {
      markPrivateCancellationStarted = resolve;
    });
    const cancelQueries = queryClient.cancelQueries.bind(queryClient);
    let deferPrivateCancellation = true;
    vi.spyOn(queryClient, "cancelQueries").mockImplementation(
      async (filters) => {
        if (deferPrivateCancellation && filters?.predicate) {
          deferPrivateCancellation = false;
          markPrivateCancellationStarted();
          await privateCancellationGate;
        }
        return cancelQueries(filters);
      },
    );

    function PrivateCacheProbe() {
      const client = useQueryClient();
      return (
        <p>
          {client.getQueryData<string[]>(["private-projects"])?.join(", ") ??
            "private cache cleared"}
        </p>
      );
    }

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <AuthGuard mode="protected">
            <PrivateCacheProbe />
          </AuthGuard>
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(getSessionOwnerId(queryClient)).toBe(user.id));
    expect(screen.getByText("anna-private-project")).toBeInTheDocument();

    server.use(
      http.get(meUrl, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal server error" },
          { status: 500 },
        ),
      ),
    );
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: sessionQueryKey });
    });
    act(() => setSessionNeedsVerification(queryClient, true));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не удалось проверить сессию. Попробуйте ещё раз.",
    );
    expect(queryClient.getQueryData(["private-projects"])).toEqual([
      "anna-private-project",
    ]);

    currentUser = otherUser;
    server.use(http.get(meUrl, () => HttpResponse.json(currentUser)));
    let refetchPromise!: Promise<void>;
    act(() => {
      refetchPromise = queryClient.refetchQueries({
        queryKey: sessionQueryKey,
      });
    });
    await privateCancellationStarted;
    expect(screen.queryByText("anna-private-project")).not.toBeInTheDocument();
    expect(queryClient.getQueryData(["private-projects"])).toEqual([
      "anna-private-project",
    ]);
    releasePrivateCancellation();
    await act(async () => {
      await refetchPromise;
    });

    await waitFor(() => {
      expect(queryClient.getQueryData(sessionQueryKey)).toEqual(otherUser);
      expect(getSessionOwnerId(queryClient)).toBe(otherUser.id);
      expect(queryClient.getQueryData(["private-projects"])).toBeUndefined();
      expect(screen.getByText("private cache cleared")).toBeInTheDocument();
    });
  });

  it("guest при ошибке сессии показывает ошибку и не переходит", async () => {
    server.use(
      http.get(meUrl, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal server error" },
          { status: 500 },
        ),
      ),
    );
    setup("guest");

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Повторить" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("контент")).not.toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("protected показывает загрузку, пока сессия проверяется", async () => {
    server.use(
      http.get(meUrl, async () => {
        await delay(50);
        return HttpResponse.json(user);
      }),
    );
    setup("protected");

    const status = screen.getByRole("status", { name: "Загрузка" });
    expect(status).toHaveAttribute("data-slot", "loader");
    expect(status.querySelectorAll('[data-slot="loader-square"]')).toHaveLength(
      7,
    );
    expect(screen.queryByText("Загрузка…")).not.toBeInTheDocument();
    expect(screen.queryByText("контент")).not.toBeInTheDocument();

    expect(await screen.findByText("контент")).toBeInTheDocument();
  });

  it.each([true, false])(
    "контейнер загрузки содержит min-h-svh только при fullHeight=%s",
    async (fullHeight) => {
      server.use(
        http.get(meUrl, async () => {
          await delay(50);
          return HttpResponse.json(user);
        }),
      );
      setup("protected", { fullHeight });

      const container = screen.getByRole("status").parentElement;

      if (fullHeight) {
        expect(container).toHaveClass("min-h-svh");
      } else {
        expect(container).not.toHaveClass("min-h-svh");
      }
    },
  );
});
