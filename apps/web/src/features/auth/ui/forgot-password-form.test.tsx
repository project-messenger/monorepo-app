import { Activity } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { rateLimitedErrorMessage } from "@/features/auth";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import { ForgotPasswordScreen } from "./forgot-password-screen";

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));

vi.mock("sonner", () => ({ toast: { error: toastError } }));

const forgotPasswordUrl = `${API_URL}/api/auth/forgot-password`;

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function renderForm(props: { resendDelaySeconds?: number } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });

  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <ForgotPasswordScreen {...props} />
      </QueryClientProvider>,
    ),
  };
}

describe("ForgotPasswordForm", () => {
  it("shows inline validation for empty and malformed email", async () => {
    const user = userEvent.setup();
    renderForm();

    expect(
      screen.getByRole("link", { name: "Вернуться ко входу" }),
    ).toHaveAttribute("href", "/login");

    await user.click(screen.getByRole("button", { name: "Отправить ссылку" }));
    expect(await screen.findByText("Введите email")).toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: "Email" }), "bad");
    await user.click(screen.getByRole("button", { name: "Отправить ссылку" }));
    expect(await screen.findByText("Некорректный email")).toBeInTheDocument();
  });

  it.each(["constructor", "__proto__"])(
    "validates %s without treating an inherited property as a cooldown",
    async (email) => {
      const user = userEvent.setup();
      const request = vi.fn();
      server.use(
        http.post(forgotPasswordUrl, () => {
          request();
          return new HttpResponse(null, { status: 204 });
        }),
      );
      renderForm();

      const emailInput = screen.getByRole("textbox", { name: "Email" });
      await user.type(emailInput, email);

      const submitButton = screen.getByRole("button", {
        name: "Отправить ссылку",
      });
      expect(submitButton).toBeEnabled();
      expect(
        screen.queryByText(
          "Если аккаунт с таким email зарегистрирован, мы отправили на него ссылку для сброса пароля.",
        ),
      ).not.toBeInTheDocument();

      await user.click(submitButton);

      expect(await screen.findByText("Некорректный email")).toBeInTheDocument();
      expect(request).not.toHaveBeenCalled();
    },
  );

  it("keeps email after submission and re-enables the same button after cooldown", async () => {
    const user = userEvent.setup();
    const request = vi.fn();
    const requestBodies: unknown[] = [];
    server.use(
      http.post(forgotPasswordUrl, async ({ request: apiRequest }) => {
        request();
        requestBodies.push(await apiRequest.json());
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderForm({ resendDelaySeconds: 1 });

    const emailInput = screen.getByRole("textbox", { name: "Email" });
    await user.type(emailInput, "you@company.ru");
    await user.click(screen.getByRole("button", { name: "Отправить ссылку" }));

    expect(emailInput).toHaveValue("you@company.ru");
    expect(
      screen.getByText(
        "Если аккаунт с таким email зарегистрирован, мы отправили на него ссылку для сброса пароля.",
      ),
    ).toBeInTheDocument();
    const resendButton = screen.getByRole("button", {
      name: "Отправить ещё раз через 00:01",
    });
    expect(resendButton).toBeDisabled();

    await user.click(emailInput);
    await user.keyboard("{Enter}");
    expect(request).toHaveBeenCalledTimes(1);

    const availableButton = await screen.findByRole("button", {
      name: "Отправить ещё раз",
    });
    expect(availableButton).toBeEnabled();
    await user.click(availableButton);
    expect(request).toHaveBeenCalledTimes(2);
    expect(requestBodies).toEqual([
      { email: "you@company.ru" },
      { email: "you@company.ru" },
    ]);
  });

  it("keeps each email's accepted state and cooldown when switching between emails", async () => {
    const user = userEvent.setup();
    const sentAt = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(sentAt);
    server.use(
      http.post(
        forgotPasswordUrl,
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    renderForm();

    const emailInput = screen.getByRole("textbox", { name: "Email" });
    await user.type(emailInput, "you@company.ru");
    await user.click(screen.getByRole("button", { name: "Отправить ссылку" }));
    expect(
      screen.getByText("Отправить ещё раз через 01:00"),
    ).toBeInTheDocument();

    await user.clear(emailInput);
    await user.type(emailInput, "other@company.ru");

    expect(
      screen.queryByText(
        "Если аккаунт с таким email зарегистрирован, мы отправили на него ссылку для сброса пароля.",
      ),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Отправить ссылку" }),
    ).toBeInTheDocument();

    vi.spyOn(Date, "now").mockReturnValue(sentAt + 5_000);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await user.clear(emailInput);
    await user.type(emailInput, " YOU@COMPANY.RU ");

    expect(
      screen.getByText(
        "Если аккаунт с таким email зарегистрирован, мы отправили на него ссылку для сброса пароля.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Отправить ещё раз через 00:55",
      }),
    ).toBeDisabled();
  });

  it("recalculates the cooldown from elapsed time when the tab becomes visible", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(
        forgotPasswordUrl,
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    renderForm();

    await user.type(
      screen.getByRole("textbox", { name: "Email" }),
      "you@company.ru",
    );
    await user.click(screen.getByRole("button", { name: "Отправить ссылку" }));
    expect(
      await screen.findByText("Отправить ещё раз через 01:00"),
    ).toBeInTheDocument();

    const currentTime = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(currentTime + 61_000);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(
      await screen.findByRole("button", { name: "Отправить ещё раз" }),
    ).toBeEnabled();
  });

  it("keeps the cooldown when a successful response arrives while Activity is hidden", async () => {
    const user = userEvent.setup();
    let releaseRequest: () => void = () => {};
    const requestGate = new Promise<void>((resolve) => {
      releaseRequest = resolve;
    });
    const requestStarted = vi.fn();
    server.use(
      http.post(forgotPasswordUrl, async () => {
        requestStarted();
        await requestGate;
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    const renderActivity = (mode: "visible" | "hidden") => (
      <QueryClientProvider client={queryClient}>
        <Activity mode={mode}>
          <ForgotPasswordScreen />
        </Activity>
      </QueryClientProvider>
    );
    const { rerender } = render(renderActivity("visible"));

    await user.type(
      screen.getByRole("textbox", { name: "Email" }),
      "you@company.ru",
    );
    await user.click(screen.getByRole("button", { name: "Отправить ссылку" }));
    await waitFor(() => expect(requestStarted).toHaveBeenCalledOnce());

    rerender(renderActivity("hidden"));
    releaseRequest();
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));

    rerender(renderActivity("visible"));
    expect(
      screen.getByText(
        "Если аккаунт с таким email зарегистрирован, мы отправили на него ссылку для сброса пароля.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Отправить ещё раз через 01:00",
      }),
    ).toBeDisabled();
  });

  it("shows server validation errors next to the email field", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(forgotPasswordUrl, () =>
        HttpResponse.json(
          {
            statusCode: 400,
            errorCode: "validation_failed",
            message: "Internal validation details",
            errors: [{ path: "email", code: "invalid_format" }],
          },
          { status: 400 },
        ),
      ),
    );
    renderForm();

    const emailInput = screen.getByRole("textbox", { name: "Email" });
    await user.type(emailInput, "you@company.ru");
    await user.click(screen.getByRole("button", { name: "Отправить ссылку" }));

    expect(await screen.findByText("Некорректный email")).toBeInTheDocument();
    expect(
      screen.queryByText("Internal validation details"),
    ).not.toBeInTheDocument();
    expect(emailInput).toHaveValue("you@company.ru");
    expect(
      screen.queryByText("Не удалось отправить письмо. Попробуйте ещё раз"),
    ).not.toBeInTheDocument();
  });

  it("shows a specific message when the server rate limit is reached", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(forgotPasswordUrl, () =>
        HttpResponse.json(
          {
            statusCode: 429,
            errorCode: "rate_limited",
            message: "Internal rate limit details",
          },
          { status: 429 },
        ),
      ),
    );
    renderForm();

    await user.type(
      screen.getByRole("textbox", { name: "Email" }),
      "you@company.ru",
    );
    await user.click(screen.getByRole("button", { name: "Отправить ссылку" }));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(toastError).toHaveBeenCalledWith(rateLimitedErrorMessage, {
      duration: 5000,
      closeButton: true,
    });
    expect(
      screen.queryByText("Internal rate limit details"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Отправить ссылку" }),
    ).toBeEnabled();
  });

  it("shows the same generic toast for forbidden-origin and network failures", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(forgotPasswordUrl, () =>
        HttpResponse.json(
          {
            statusCode: 403,
            errorCode: "origin_refused",
            message: "Trusted origin configuration details",
          },
          { status: 403 },
        ),
      ),
    );
    renderForm();

    await user.type(
      screen.getByRole("textbox", { name: "Email" }),
      "you@company.ru",
    );
    await user.click(screen.getByRole("button", { name: "Отправить ссылку" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Не удалось отправить письмо. Попробуйте ещё раз",
        { duration: 5000, closeButton: true },
      ),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Trusted origin configuration details"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Отправить ссылку" }),
    ).toBeEnabled();
    expect(
      screen.queryByText(/Отправить ещё раз через/),
    ).not.toBeInTheDocument();

    const emailInput = screen.getByRole("textbox", { name: "Email" });
    await user.type(emailInput, "x");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    server.use(http.post(forgotPasswordUrl, () => HttpResponse.error()));
    await user.clear(emailInput);
    await user.type(emailInput, "you@company.ru");
    await user.click(screen.getByRole("button", { name: "Отправить ссылку" }));

    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("ignores a request error after leaving the screen", async () => {
    const user = userEvent.setup();
    toastError.mockClear();
    let releaseRequest: () => void = () => {};
    const requestGate = new Promise<void>((resolve) => {
      releaseRequest = resolve;
    });
    const requestStarted = vi.fn();
    server.use(
      http.post(forgotPasswordUrl, async () => {
        requestStarted();
        await requestGate;
        return HttpResponse.json(
          { statusCode: 500, message: "Internal error" },
          { status: 500 },
        );
      }),
    );
    const { queryClient, unmount } = renderForm();

    await user.type(
      screen.getByRole("textbox", { name: "Email" }),
      "you@company.ru",
    );
    await user.click(screen.getByRole("button", { name: "Отправить ссылку" }));
    await waitFor(() => expect(requestStarted).toHaveBeenCalledOnce());

    unmount();
    releaseRequest();

    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(toastError).not.toHaveBeenCalled();
  });

  it("disables the input and submit button while the request is pending", async () => {
    const user = userEvent.setup();
    let releaseRequest: () => void = () => {};
    const requestGate = new Promise<void>((resolve) => {
      releaseRequest = resolve;
    });
    server.use(
      http.post(forgotPasswordUrl, async () => {
        await requestGate;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderForm();

    const emailInput = screen.getByRole("textbox", { name: "Email" });
    await user.type(emailInput, "you@company.ru");
    await user.click(screen.getByRole("button", { name: "Отправить ссылку" }));

    const pendingButton = await screen.findByRole("button", {
      name: "Отправляем…",
    });
    expect(emailInput).toBeDisabled();
    expect(pendingButton).toBeDisabled();

    releaseRequest();
    await waitFor(() => {
      expect(
        screen.getByText(
          "Если аккаунт с таким email зарегистрирован, мы отправили на него ссылку для сброса пароля.",
        ),
      ).toBeInTheDocument();
    });
  });
});
