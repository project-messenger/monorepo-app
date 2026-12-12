import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { AuthFlow } from "./auth-flow";

vi.mock("next/navigation", () => ({
  usePathname: () => "/login",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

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
});
