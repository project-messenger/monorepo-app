import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { WorkspaceMembersPage } from "./workspace-members-page";

const { toastError, toastSuccess } = vi.hoisted(() => ({
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { error: toastError, success: toastSuccess },
}));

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

  it("показывает спиннер в кнопке отправки приглашения, пока запрос не завершён", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const createdInvitation = {
      id: "6f1c1c3e-0000-4000-8000-000000000011",
      email: "petr@orbital.team",
      role: "member",
      emailStatus: "sent",
      createdAt: "2026-12-02T10:00:00.000Z",
    };
    let created = false;
    server.use(
      http.get(`${API_URL}/api/auth/me`, () =>
        HttpResponse.json({
          id: "6f1c1c3e-0000-4000-8000-000000000001",
          name: "Анна Смирнова",
          email: "anna@orbital.team",
        }),
      ),
      http.get(`${API_URL}/api/workspaces/${workspaceId}`, () =>
        HttpResponse.json({ id: workspaceId, name: "Orbital", role: "owner" }),
      ),
      http.get(`${API_URL}/api/workspaces/${workspaceId}/members`, () =>
        HttpResponse.json([]),
      ),
      http.get(`${API_URL}/api/workspaces/${workspaceId}/invitations`, () =>
        HttpResponse.json(created ? [createdInvitation] : []),
      ),
      http.post(
        `${API_URL}/api/workspaces/${workspaceId}/invitations`,
        async () => {
          await delay(50);
          created = true;
          return HttpResponse.json(createdInvitation, { status: 201 });
        },
      ),
    );

    const user = userEvent.setup();
    render(
      <QueryClientProvider client={queryClient}>
        <WorkspaceMembersPage workspaceId={workspaceId} />
      </QueryClientProvider>,
    );

    await user.type(
      await screen.findByLabelText("Почта участника"),
      "petr@orbital.team",
    );
    const submitButton = screen.getByRole("button", { name: "Отправить" });
    expect(submitButton.querySelector('[data-icon="inline-start"]')).toBeNull();

    await user.click(submitButton);

    await waitFor(() => {
      expect(submitButton).toHaveTextContent("Отправляем…");
      expect(
        submitButton.querySelector('[data-icon="inline-start"]'),
      ).not.toBeNull();
    });
    expect(submitButton).toBeDisabled();

    await user.click(screen.getByRole("tab", { name: /Приглашения/ }));
    expect(await screen.findByText("petr@orbital.team")).toBeInTheDocument();

    await waitFor(() => {
      expect(submitButton).toHaveTextContent("Отправить");
      expect(
        submitButton.querySelector('[data-icon="inline-start"]'),
      ).toBeNull();
    });
  });

  it("повторное приглашение на тот же адрес показывает ошибку и сохраняет введённое значение", async () => {
    toastError.mockClear();
    toastSuccess.mockClear();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    server.use(
      http.get(`${API_URL}/api/auth/me`, () =>
        HttpResponse.json({
          id: "6f1c1c3e-0000-4000-8000-000000000001",
          name: "Анна Смирнова",
          email: "anna@orbital.team",
        }),
      ),
      http.get(`${API_URL}/api/workspaces/${workspaceId}`, () =>
        HttpResponse.json({ id: workspaceId, name: "Orbital", role: "owner" }),
      ),
      http.get(`${API_URL}/api/workspaces/${workspaceId}/members`, () =>
        HttpResponse.json([]),
      ),
      http.get(`${API_URL}/api/workspaces/${workspaceId}/invitations`, () =>
        HttpResponse.json([]),
      ),
      http.post(`${API_URL}/api/workspaces/${workspaceId}/invitations`, () =>
        HttpResponse.json(
          {
            statusCode: 409,
            message: "Invitation already pending",
            errorCode: "invitation_pending",
          },
          { status: 409 },
        ),
      ),
    );

    const user = userEvent.setup();
    render(
      <QueryClientProvider client={queryClient}>
        <WorkspaceMembersPage workspaceId={workspaceId} />
      </QueryClientProvider>,
    );

    const emailInput = await screen.findByLabelText("Почта участника");
    await user.type(emailInput, "petr@orbital.team");
    await user.click(screen.getByRole("button", { name: "Отправить" }));

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(
        "Приглашение уже отправлено, сначала отзовите его",
      );
    });
    expect(toastSuccess).not.toHaveBeenCalledWith("Приглашение отправлено");
    expect(emailInput).toHaveValue("petr@orbital.team");

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Отправить" })).toBeEnabled();
    });
  });
});
