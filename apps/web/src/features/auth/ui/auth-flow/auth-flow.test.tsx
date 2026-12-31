import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { AuthFlow } from "./auth-flow";
import { AuthGuard } from "../guards/auth-guard";
import { AuthProvider } from "../provider/auth-provider";

const { push, replace } = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
}));
let searchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  usePathname: () => "/login",
  useRouter: () => ({ push, replace }),
  useSearchParams: () => searchParams,
}));

beforeEach(() => {
  push.mockClear();
  replace.mockClear();
  searchParams = new URLSearchParams();
});

function setup(ui: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>,
  );
}

describe("AuthFlow", () => {
  it("режим register показывает форму регистрации", () => {
    setup(<AuthFlow mode="register" />);

    expect(screen.getByText(/Начните работать/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Создать аккаунт" }),
    ).toBeDefined();
  });

  it("режим login показывает форму входа", () => {
    setup(<AuthFlow mode="login" />);

    expect(screen.getByText("С возвращением")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Войти" })).toBeDefined();
  });

  it("AuthGuard и AuthFlow после входа с returnTo делают один переход", async () => {
    let workspacesRequests = 0;
    searchParams = new URLSearchParams({
      returnTo: "/abc/members?tab=members",
    });
    server.use(
      http.get(`${API_URL}/api/auth/me`, () =>
        HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        ),
      ),
      http.post(`${API_URL}/api/auth/login`, () =>
        HttpResponse.json({
          id: "6f1c1c3e-0000-4000-8000-000000000000",
          email: "anna@orbital.team",
          name: "Анна",
        }),
      ),
      http.get(`${API_URL}/api/workspaces`, () => {
        workspacesRequests += 1;
        return HttpResponse.json([]);
      }),
    );
    setup(
      <AuthProvider>
        <AuthGuard mode="guest">
          <AuthFlow mode="login" />
        </AuthGuard>
      </AuthProvider>,
    );

    await userEvent.type(
      await screen.findByLabelText("Рабочая почта"),
      "anna@orbital.team",
    );
    await userEvent.type(screen.getByLabelText("Пароль"), "password123");
    await userEvent.click(screen.getByRole("button", { name: "Войти" }));

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/abc/members?tab=members"),
    );
    expect(replace).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    expect(workspacesRequests).toBe(0);
  });
});
