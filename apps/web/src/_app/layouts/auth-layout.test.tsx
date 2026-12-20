import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { AuthProvider } from "@/features/auth";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { AuthLayout } from "./auth-layout";

const meUrl = `${API_URL}/api/auth/me`;

const replace = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/login",
  useSearchParams: () => new URLSearchParams(),
}));

describe("AuthLayout", () => {
  it("keeps the form as the main content and the shared story as a complementary region", async () => {
    server.use(
      http.get(meUrl, () =>
        HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        ),
      ),
    );
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <AuthLayout params={Promise.resolve({})}>
            <h1>Вход в аккаунт</h1>
            <form aria-label="Вход">
              <button>Войти</button>
            </form>
          </AuthLayout>
        </AuthProvider>
      </QueryClientProvider>,
    );

    const main = within(screen.getByRole("main"));
    expect(await main.findByRole("heading", { level: 1 })).toHaveTextContent(
      "Вход в аккаунт",
    );
    expect(await main.findByRole("form", { name: "Вход" })).toBeInTheDocument();
    const story = within(screen.getByRole("complementary"));
    expect(story.getByRole("heading", { level: 2 })).toHaveTextContent(
      "Хорошая работа начинается с разговора.",
    );
    expect(screen.getByRole("link", { name: "синк /" })).toHaveAttribute(
      "href",
      "/",
    );
  });
});
