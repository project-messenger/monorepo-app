import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PasswordResetScreen } from "./password-reset-screen";

const { routerReplace } = vi.hoisted(() => ({ routerReplace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: routerReplace }),
  usePathname: () => "/reset-password",
}));

describe("PasswordResetScreen", () => {
  it("renders the new-password form with the shared return-to-login link", () => {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <PasswordResetScreen state="new-password" token="test-token" />
      </QueryClientProvider>,
    );

    expect(
      screen.getByRole("heading", { name: "Новый пароль" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Новый пароль")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Вернуться ко входу" }),
    ).toHaveAttribute("href", "/login");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders the invalid-link message and both recovery links", () => {
    render(<PasswordResetScreen state="invalid-link" />);

    expect(
      screen.getByRole("heading", { name: "Ссылка недействительна" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Срок её действия мог истечь или ссылка уже была использована.",
    );
    expect(
      screen.getByRole("button", { name: /Запросить новую ссылку/ }),
    ).toHaveAttribute("href", "/forgot-password");
    expect(
      screen.getByRole("link", { name: "Вернуться ко входу" }),
    ).toHaveAttribute("href", "/login");
    expect(screen.queryByLabelText("Новый пароль")).not.toBeInTheDocument();
  });
});
