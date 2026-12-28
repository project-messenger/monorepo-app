import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AuthProvider } from "@/features/auth";
import { sessionQueryKey } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { HomePage } from "./home-page";

const { router } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn() },
}));
const searchParams = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/home",
  useSearchParams: () => searchParams,
}));

describe("HomePage", () => {
  afterEach(() => vi.useRealTimers());
  it.each([[], [{ id: "studio", name: "Studio", role: "member" }]])(
    "shows cached session and static metrics independently of workspaces (%j)",
    async (...workspaces) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 11, 26, workspaces.length ? 20 : 2));
      let sessionRequests = 0;
      server.use(
        http.get(`${API_URL}/api/auth/me`, () => {
          sessionRequests++;
          return new HttpResponse(null, { status: 500 });
        }),
        http.get(`${API_URL}/api/workspaces`, () =>
          HttpResponse.json(workspaces),
        ),
      );
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      client.setQueryData(sessionQueryKey, {
        id: "user",
        name: "Анна",
        email: "anna@example.com",
      });
      render(
        <QueryClientProvider client={client}>
          <AuthProvider>
            <HomePage />
          </AuthProvider>
        </QueryClientProvider>,
      );

      const user = userEvent.setup();
      await user.click(
        await screen.findByRole("button", { name: "Пространства" }),
      );
      if (workspaces.length > 0) {
        expect(
          await screen.findByRole("menuitem", { name: "Studio" }),
        ).toBeVisible();
      } else {
        expect(await screen.findByText("Пока нет пространств")).toBeVisible();
      }
      await user.keyboard("{Escape}");
      await waitFor(() =>
        expect(screen.queryByRole("menu")).not.toBeInTheDocument(),
      );

      const main = within(screen.getByRole("main"));
      expect(main.getByRole("heading", { level: 1 })).toHaveTextContent(
        "Добрый день, Анна",
      );
      for (const label of [
        "Мои задачи",
        "Запросов на проверку",
        "Новых упоминаний",
      ]) {
        expect(main.getByText(label)).toBeVisible();
      }
      expect(main.getAllByText("0", { exact: true })).toHaveLength(3);
      expect(
        main.getByText("Остальные виджеты в процессе разработки"),
      ).toBeVisible();
      expect(screen.getByRole("link", { name: "Главная" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(sessionRequests).toBe(0);
    },
  );
});
