import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthFlow } from "./auth-flow";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/login",
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => {
  push.mockClear();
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

  it("вход с returnTo возвращает на исходную страницу", async () => {
    setup(<AuthFlow mode="login" returnTo="/abc/members" />);

    await userEvent.type(
      screen.getByLabelText("Рабочая почта"),
      "anna@orbital.team",
    );
    await userEvent.type(screen.getByLabelText("Пароль"), "password123");
    await userEvent.click(screen.getByRole("button", { name: "Войти" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/abc/members"));
    expect(push).toHaveBeenCalledTimes(1);
  });
});
