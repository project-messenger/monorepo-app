import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { User } from "@/shared/api";
import { server } from "@/shared/api/mocks/node";
import { API_URL } from "@/shared/config";

import {
  EMAIL_VERIFICATION_RESEND_DELAY_SECONDS,
  emailVerificationCopy,
} from "../config/email-verification";
import { EmailVerification } from "./email-verification";

const verifyUrl = `${API_URL}/api/auth/verify-email`;
const resendUrl = `${API_URL}/api/auth/verify-email/resend`;

const user: User = {
  id: "6f1c1c3e-0000-4000-8000-000000000000",
  email: "you@company.ru",
  name: "Иван",
};

// Вне App Router useSearchParams возвращает null.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const realSetTimeout = globalThis.setTimeout;

// Доводит countdown повторной отправки до нуля: хук тикает по одну секунду,
// и между тиками React должен отрендериться — даём ему реальный macrotask,
// иначе fake timers остановятся на первом тике.
async function reachResendReady() {
  for (
    let second = 0;
    second < EMAIL_VERIFICATION_RESEND_DELAY_SECONDS;
    second += 1
  ) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
      await new Promise((resolve) => realSetTimeout(resolve, 0));
    });
  }
}

function setup(onVerified: (user: User) => void, onBack: () => void) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <EmailVerification
        email={user.email}
        password="password123"
        onBack={onBack}
        onVerified={onVerified}
      />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe("EmailVerification", () => {
  it("показывает интро с почтой и зовёт onBack по ссылке «Изменить почту»", async () => {
    const onBack = vi.fn();
    setup(vi.fn(), onBack);

    expect(screen.getByText(emailVerificationCopy.title)).toBeInTheDocument();
    expect(
      screen.getByText(emailVerificationCopy.description(user.email)),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: emailVerificationCopy.changeEmail }),
    );

    expect(onBack).toHaveBeenCalled();
  });

  it("после ввода шести цифр подтверждает почту без нажатия кнопки", async () => {
    server.use(http.post(verifyUrl, () => HttpResponse.json(user)));
    const onVerified = vi.fn();
    setup(onVerified, vi.fn());

    await userEvent.type(
      screen.getByLabelText(emailVerificationCopy.codeLabel),
      "123456",
    );

    await waitFor(() => {
      expect(onVerified).toHaveBeenCalledWith(user);
    });
  });

  it("при неверном коде показывает ошибку поля и очищает ввод", async () => {
    server.use(
      http.post(verifyUrl, () =>
        HttpResponse.json(
          { statusCode: 400, errorCode: "invalid_code", message: "x" },
          { status: 400 },
        ),
      ),
    );
    setup(vi.fn(), vi.fn());

    const codeInput = screen.getByLabelText(emailVerificationCopy.codeLabel);
    await userEvent.type(codeInput, "123456");

    expect(
      await screen.findByText(emailVerificationCopy.invalidCode),
    ).toBeInTheDocument();
    expect(codeInput).toHaveValue("");
  });

  it("кнопка подтверждения заблокирована, пока код короче шести цифр", async () => {
    setup(vi.fn(), vi.fn());

    const submitButton = screen.getByRole("button", {
      name: emailVerificationCopy.submit,
    });
    expect(submitButton).toBeDisabled();

    await userEvent.type(
      screen.getByLabelText(emailVerificationCopy.codeLabel),
      "123",
    );

    expect(
      screen.getByRole("button", { name: emailVerificationCopy.submit }),
    ).toBeDisabled();
  });

  it("кнопка повторной отправки перезапускает countdown и показывает уведомление", async () => {
    vi.useFakeTimers();
    server.use(
      http.post(resendUrl, () => new HttpResponse(null, { status: 204 })),
    );
    setup(vi.fn(), vi.fn());

    expect(
      screen.getByRole("button", {
        name: emailVerificationCopy.resendCountdown("01:00"),
      }),
    ).toBeDisabled();

    await reachResendReady();

    const resendButton = screen.getByRole("button", {
      name: emailVerificationCopy.resend,
    });
    expect(resendButton).toBeEnabled();

    // Клик через fireEvent: userEvent под fake timers ждёт внутренний
    // setTimeout, который здесь никто не двигает.
    await act(async () => {
      fireEvent.click(resendButton);
      await new Promise((resolve) => realSetTimeout(resolve, 0));
    });

    expect(screen.getByRole("status")).toHaveTextContent(
      emailVerificationCopy.resendSent,
    );
  });
});
