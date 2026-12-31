import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { sessionQueryKey, type User } from "@/shared/api";
import { ROUTES } from "@/shared/config";

import { clearSession } from "../../model/session/handle-expired-session";
import { storeSessionUser } from "../../model/session/store-session-user";
import { AuthGuard } from "./auth-guard";
import { AuthProvider } from "../provider/auth-provider";

const { replace } = vi.hoisted(() => ({
  replace: vi.fn(),
}));

const searchParams = new URLSearchParams();
beforeEach(() => {
  replace.mockClear();
  searchParams.delete("returnTo");
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/workspace/direct-messages/conversation",
  useSearchParams: () => searchParams,
}));

const user: User = {
  id: "6f1c1c3e-0000-4000-8000-000000000001",
  name: "Иван",
  email: "ivan@example.com",
};

describe("AuthGuard — повторные переходы при смене сессии", () => {
  it("повторно перенаправляет на страницу входа после восстановления и завершения сессии", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    queryClient.setQueryData(sessionQueryKey, user);

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <AuthGuard mode="protected">
            <p>Защищённый контент</p>
          </AuthGuard>
        </AuthProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Защищённый контент")).toBeInTheDocument();

    await act(async () => {
      await clearSession(queryClient, { explicitLogout: true });
    });

    await waitFor(() => {
      expect(replace).toHaveBeenCalledTimes(1);
      expect(replace).toHaveBeenNthCalledWith(1, ROUTES.LOGIN);
    });

    await act(async () => {
      await storeSessionUser(queryClient, user);
    });

    expect(await screen.findByText("Защищённый контент")).toBeInTheDocument();

    await act(async () => {
      await clearSession(queryClient, { explicitLogout: true });
    });

    await waitFor(() => {
      expect(replace).toHaveBeenCalledTimes(2);
      expect(replace).toHaveBeenNthCalledWith(2, ROUTES.LOGIN);
    });
  });

  it("повторно перенаправляет пользователя после выхода и нового входа", async () => {
    const returnTo = "/workspace/direct-messages/conversation";

    searchParams.set("returnTo", returnTo);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    queryClient.setQueryData(sessionQueryKey, null);

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <AuthGuard mode="guest">
            <p>Форма входа</p>
          </AuthGuard>
        </AuthProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Форма входа")).toBeInTheDocument();

    await act(async () => {
      await storeSessionUser(queryClient, user);
    });

    await waitFor(() => {
      expect(replace).toHaveBeenCalledTimes(1);
      expect(replace).toHaveBeenNthCalledWith(1, returnTo);
    });

    await act(async () => {
      await clearSession(queryClient, { explicitLogout: true });
    });

    expect(await screen.findByText("Форма входа")).toBeInTheDocument();

    await act(async () => {
      await storeSessionUser(queryClient, user);
    });

    await waitFor(() => {
      expect(replace).toHaveBeenCalledTimes(2);
      expect(replace).toHaveBeenNthCalledWith(2, returnTo);
    });
  });
});
