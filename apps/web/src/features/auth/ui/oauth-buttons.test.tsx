import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OAuthButtons } from "./oauth-buttons";

const searchParams = vi.hoisted(() => ({ current: new URLSearchParams() }));

vi.mock("next/navigation", () => ({
  useSearchParams: () => searchParams.current,
}));

afterEach(() => {
  searchParams.current = new URLSearchParams();
});

function hrefOf(name: string) {
  return new URL(screen.getByRole("button", { name }).getAttribute("href")!);
}

describe("OAuthButtons", () => {
  it("показывает только кнопку GitHub для входа", () => {
    render(<OAuthButtons intent="login" />);

    expect(hrefOf("Войти через GitHub").pathname).toBe("/api/auth/github");

    expect(
      screen.queryByRole("button", { name: "Войти через Google" }),
    ).not.toBeInTheDocument();
  });

  it("показывает только кнопку GitHub для регистрации", () => {
    render(<OAuthButtons intent="register" />);

    expect(
      screen.getByRole("button", { name: "Продолжить с GitHub" }),
    ).toBeInTheDocument();

    expect(
      screen.queryByRole("button", { name: "Продолжить с Google" }),
    ).not.toBeInTheDocument();
  });

  it("передаёт returnTo из URL страницы", () => {
    searchParams.current = new URLSearchParams("returnTo=/chats");
    render(<OAuthButtons intent="login" />);

    expect(hrefOf("Войти через GitHub").searchParams.get("returnTo")).toBe(
      "/chats",
    );
  });

  it("показывает ошибку, с которой вернул бэкенд", () => {
    searchParams.current = new URLSearchParams("error=access_denied");
    render(<OAuthButtons intent="login" />);

    expect(
      screen.getByText("Вход отменён: доступ не был предоставлен."),
    ).toBeInTheDocument();
  });

  it("сохраняет returnTo из редиректа с ошибкой при повторном входе", () => {
    searchParams.current = new URLSearchParams(
      "error=access_denied&returnTo=%2Fchats%2F42",
    );
    render(<OAuthButtons intent="login" />);

    expect(
      screen.getByText("Вход отменён: доступ не был предоставлен."),
    ).toBeInTheDocument();
    expect(hrefOf("Войти через GitHub").searchParams.get("returnTo")).toBe(
      "/chats/42",
    );
  });
});
