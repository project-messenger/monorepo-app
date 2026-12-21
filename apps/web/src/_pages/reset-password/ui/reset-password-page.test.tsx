import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ResetPasswordPage } from "./reset-password-page";

describe("ResetPasswordPage", () => {
  it("shows the invalid-link screen when the token is missing", async () => {
    const page = await ResetPasswordPage({
      searchParams: Promise.resolve({}),
    });
    render(page);

    expect(
      screen.getByRole("heading", { name: "Ссылка недействительна" }),
    ).toBeInTheDocument();
  });

  it("shows the invalid-link screen when the token exceeds the API limit", async () => {
    const page = await ResetPasswordPage({
      searchParams: Promise.resolve({ token: "x".repeat(257) }),
    });
    render(page);

    expect(
      screen.getByRole("heading", { name: "Ссылка недействительна" }),
    ).toBeInTheDocument();
  });
});
