import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";
import { githubSettingsErrorMessage } from "../model/github-settings";
import { GithubAccountCard } from "./github-account-card";

const { toastError, toastSuccess } = vi.hoisted(() => ({
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { error: toastError, success: toastSuccess },
}));

const baseProps = {
  workspaceId: "6f1c1c3e-0000-4000-8000-000000000001",
  projectId: "6f1c1c3e-0000-4000-8000-000000000002",
  canLink: true,
};

function renderCard(
  viewer: {
    githubLogin: string | null;
    githubLinked: boolean;
    hasPassword: boolean;
  },
  result?: string,
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <GithubAccountCard {...baseProps} viewer={viewer} result={result} />
    </QueryClientProvider>,
  );
}

describe("GithubAccountCard", () => {
  beforeEach(() => {
    toastError.mockClear();
    toastSuccess.mockClear();
  });

  it("не показывает успех подключения без текущей привязки аккаунта", () => {
    renderCard(
      { githubLogin: null, githubLinked: false, hasPassword: true },
      "connected",
    );

    expect(
      screen.queryByText("GitHub-аккаунт подключён."),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Подключить GitHub/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Отключить GitHub-аккаунт/ }),
    ).toBeNull();
  });

  it("показывает успех OAuth и кнопку отключения при текущей привязке аккаунта", () => {
    renderCard(
      { githubLogin: "octocat", githubLinked: true, hasPassword: true },
      "connected",
    );

    expect(screen.getByText("GitHub-аккаунт подключён.")).toBeInTheDocument();
    expect(screen.getByText("Подключён аккаунт @octocat")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Отключить GitHub-аккаунт" }),
    ).toBeInTheDocument();
  });

  it("показывает отвязку и повторное подключение, если токены GitHub недействительны", () => {
    renderCard({
      githubLogin: null,
      githubLinked: true,
      hasPassword: true,
    });

    expect(
      screen.getByText(
        "GitHub-аккаунт привязан, но доступ к GitHub истёк или отозван. Подключите GitHub заново или отвяжите аккаунт.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Подключить GitHub заново" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Отключить GitHub-аккаунт" }),
    ).toBeInTheDocument();
  });

  it("показывает ошибку OAuth независимо от текущей привязки", () => {
    renderCard(
      { githubLogin: null, githubLinked: false, hasPassword: true },
      "access_denied",
    );

    expect(
      screen.getByText("Подключение GitHub отменено: доступ не предоставлен."),
    ).toBeInTheDocument();
  });

  it("отвязывает GitHub-аккаунт после подтверждения и показывает предупреждение без пароля", async () => {
    let deleteCalled = false;
    server.use(
      http.delete(`${API_URL}/api/auth/github/link`, () => {
        deleteCalled = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    renderCard({
      githubLogin: "octocat",
      githubLinked: true,
      hasPassword: false,
    });

    await user.click(
      screen.getByRole("button", { name: "Отключить GitHub-аккаунт" }),
    );
    expect(
      await screen.findByText("Отключить GitHub-аккаунт?"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "У вашего аккаунта нет пароля: вы входите только через GitHub. Текущая сессия останется, но после выхода задайте пароль через восстановление по email, чтобы снова войти.",
      ),
    ).toBeInTheDocument();
    expect(deleteCalled).toBe(false);

    await user.click(screen.getByRole("button", { name: "Отключить" }));

    await waitFor(() => expect(deleteCalled).toBe(true));
    expect(toastSuccess).toHaveBeenCalledWith("GitHub-аккаунт отключён");
    await waitFor(() =>
      expect(
        screen.queryByText("Отключить GitHub-аккаунт?"),
      ).not.toBeInTheDocument(),
    );
  });

  it("не показывает предупреждение о пароле и отменяет отвязку", async () => {
    let deleteCalled = false;
    server.use(
      http.delete(`${API_URL}/api/auth/github/link`, () => {
        deleteCalled = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    renderCard({
      githubLogin: "octocat",
      githubLinked: true,
      hasPassword: true,
    });

    await user.click(
      screen.getByRole("button", { name: "Отключить GitHub-аккаунт" }),
    );
    expect(
      await screen.findByText("Отключить GitHub-аккаунт?"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/У вашего аккаунта нет пароля/),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Отмена" }));

    await waitFor(() =>
      expect(
        screen.queryByText("Отключить GitHub-аккаунт?"),
      ).not.toBeInTheDocument(),
    );
    expect(deleteCalled).toBe(false);
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("показывает ошибку и оставляет диалог открытым, если отвязка не удалась", async () => {
    server.use(
      http.delete(`${API_URL}/api/auth/github/link`, () =>
        HttpResponse.json(
          { statusCode: 500, message: "Internal server error" },
          { status: 500 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderCard({
      githubLogin: "octocat",
      githubLinked: true,
      hasPassword: true,
    });

    await user.click(
      screen.getByRole("button", { name: "Отключить GitHub-аккаунт" }),
    );
    await user.click(await screen.findByRole("button", { name: "Отключить" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        githubSettingsErrorMessage(new ApiError(500, {})),
      ),
    );
    expect(screen.getByText("Отключить GitHub-аккаунт?")).toBeInTheDocument();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("скрывает устаревшую ошибку привязки и убирает github из URL после отвязки", async () => {
    window.history.replaceState(
      null,
      "",
      "/ws/projects/pr/github?github=another_account_linked&installationId=123",
    );
    server.use(
      http.delete(
        `${API_URL}/api/auth/github/link`,
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    const user = userEvent.setup();
    renderCard(
      { githubLogin: "octocat", githubLinked: true, hasPassword: true },
      "another_account_linked",
    );

    expect(
      screen.getByText(
        "К вашему профилю уже привязан другой GitHub-аккаунт. Сначала отвяжите его, затем подключите новый.",
      ),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Отключить GitHub-аккаунт" }),
    );
    await user.click(await screen.findByRole("button", { name: "Отключить" }));

    await waitFor(() =>
      expect(
        screen.queryByText(/К вашему профилю уже привязан другой/),
      ).not.toBeInTheDocument(),
    );
    expect(window.location.pathname).toBe("/ws/projects/pr/github");
    expect(
      new URLSearchParams(window.location.search).get("github"),
    ).toBeNull();
    expect(
      new URLSearchParams(window.location.search).get("installationId"),
    ).toBe("123");
  });
});
