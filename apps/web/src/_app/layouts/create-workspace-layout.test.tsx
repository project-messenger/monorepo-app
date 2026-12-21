import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { AuthProvider } from "@/features/auth";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { CreateWorkspaceLayout } from "./create-workspace-layout";

const meUrl = `${API_URL}/api/auth/me`;

const user = {
  id: "6f1c1c3e-0000-4000-8000-000000000000",
  email: "you@company.ru",
  name: "Иван",
};

const replace = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/create-workspace",
  useSearchParams: () => new URLSearchParams(),
}));

describe("CreateWorkspaceLayout", () => {
  it("показывает форму и переключатель темы без ссылки на лендинг", async () => {
    server.use(http.get(meUrl, () => HttpResponse.json(user)));
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <CreateWorkspaceLayout params={Promise.resolve({})}>
            <h1>Создание пространства</h1>
          </CreateWorkspaceLayout>
        </AuthProvider>
      </QueryClientProvider>,
    );

    const main = within(screen.getByRole("main"));
    expect(await main.findByRole("heading", { level: 1 })).toHaveTextContent(
      "Создание пространства",
    );
    expect(
      main.getByRole("button", { name: "Переключить тему" }),
    ).toBeInTheDocument();
    expect(
      main.queryByRole("link", { name: /На главную/ }),
    ).not.toBeInTheDocument();
  });
});
