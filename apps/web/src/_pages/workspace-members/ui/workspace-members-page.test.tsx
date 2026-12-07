import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { WorkspaceMembersPage } from "./workspace-members-page";

const workspaceId = "6f1c1c3e-0000-4000-8000-000000000001";

describe("WorkspaceMembersPage", () => {
  it("показывает шапку страницы и блок команды", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    server.use(
      http.get(`${API_URL}/api/auth/me`, () =>
        HttpResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        ),
      ),
      http.get(`${API_URL}/api/workspaces/${workspaceId}`, () =>
        HttpResponse.json({ id: workspaceId, name: "Orbital", role: "member" }),
      ),
      http.get(`${API_URL}/api/workspaces/${workspaceId}/members`, () =>
        HttpResponse.json([]),
      ),
      http.get(`${API_URL}/api/workspaces/${workspaceId}/invitations`, () =>
        HttpResponse.json([]),
      ),
    );

    render(
      <QueryClientProvider client={queryClient}>
        <WorkspaceMembersPage workspaceId={workspaceId} />
      </QueryClientProvider>,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Команда и доступ" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Команда делает пространство живым",
      }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("tab", { name: /Участники/ }),
    ).toBeInTheDocument();
  });
});
