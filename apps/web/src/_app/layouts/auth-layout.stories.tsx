import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { http, HttpResponse } from "msw";

import { createMswLoader } from "../../../.storybook/msw-loader";
import {
  AuthProvider,
  EmailVerification,
  useEmailVerification,
} from "@/features/auth";
import { sessionQueryKey } from "@/shared/api";
import { Toaster } from "@/shared/ui/sonner";
import { API_URL } from "@/shared/config";

import { AuthLayout } from "./auth-layout";

const EMAIL = "anna@orbital.team";
const VERIFY_URL = `${API_URL}/api/auth/verify-email`;
const RESEND_URL = `${API_URL}/api/auth/verify-email/resend`;
const ME_URL = `${API_URL}/api/auth/me`;

const invalidCodeHandler = http.post(VERIFY_URL, () =>
  HttpResponse.json(
    { statusCode: 400, errorCode: "invalid_code", message: "Invalid code" },
    { status: 400 },
  ),
);

const expiredCodeHandler = http.post(VERIFY_URL, () =>
  HttpResponse.json(
    { statusCode: 400, errorCode: "code_expired", message: "Code expired" },
    { status: 400 },
  ),
);

const resendErrorHandler = http.post(RESEND_URL, () =>
  HttpResponse.json({ message: "Server error" }, { status: 500 }),
);

const sessionHandler = http.get(ME_URL, () =>
  HttpResponse.json(
    { statusCode: 401, message: "Unauthorized" },
    { status: 401 },
  ),
);

function EmailVerificationPreview(props: { resendDelaySeconds?: number }) {
  const { resendDelaySeconds } = props;
  const [queryClient] = useState(() => {
    const client = new QueryClient({
      defaultOptions: {
        mutations: { retry: false },
        queries: { retry: false, staleTime: Infinity },
      },
    });
    // useSession выставляет staleTime 5 минут, поэтому рефетч возможен;
    // MSW-обработчик GET /api/auth/me ответит 401, и гостевое состояние сохранится.
    client.setQueryData(sessionQueryKey, null);
    return client;
  });

  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <>
            <VerificationStateContent resendDelaySeconds={resendDelaySeconds} />
            <Toaster />
          </>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

function VerificationStateContent(props: { resendDelaySeconds?: number }) {
  const { resendDelaySeconds } = props;
  const state = useEmailVerification({
    email: EMAIL,
    password: "example-password",
    onVerified: () => undefined,
    ...(resendDelaySeconds === undefined ? {} : { resendDelaySeconds }),
  });

  return (
    <AuthLayout params={Promise.resolve({})}>
      <EmailVerification email={EMAIL} state={state} onBack={() => undefined} />
    </AuthLayout>
  );
}

const meta = {
  title: "Auth/Email verification",
  component: EmailVerificationPreview,
  parameters: { layout: "fullscreen", nextjs: { appDirectory: true } },
} satisfies Meta<typeof EmailVerificationPreview>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { loaders: [createMswLoader(sessionHandler)] };

export const InvalidCode: Story = {
  loaders: [createMswLoader(sessionHandler, invalidCodeHandler)],
};

export const ExpiredCode: Story = {
  loaders: [createMswLoader(sessionHandler, expiredCodeHandler)],
};

export const ResendError: Story = {
  args: { resendDelaySeconds: 0 },
  loaders: [createMswLoader(sessionHandler, resendErrorHandler)],
};
