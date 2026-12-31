import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { http, HttpResponse } from "msw";

import { createMswLoader } from "../../../.storybook/msw-loader";
import { ThemeProvider } from "@/_app/api/theme-provider";
import {
  AuthProvider,
  ForgotPasswordScreen,
  PasswordResetScreen,
} from "@/features/auth";
import { sessionQueryKey } from "@/shared/api";
import { API_URL } from "@/shared/config";
import { Toaster } from "@/shared/ui/sonner";

import { AuthLayout } from "./auth-layout";

const ME_URL = `${API_URL}/api/auth/me`;
const FORGOT_PASSWORD_URL = `${API_URL}/api/auth/forgot-password`;
const RESET_PASSWORD_URL = `${API_URL}/api/auth/reset-password`;

const guestSessionHandler = http.get(ME_URL, () =>
  HttpResponse.json(
    { statusCode: 401, message: "Unauthorized" },
    { status: 401 },
  ),
);

const forgotPasswordSuccessHandler = http.post(
  FORGOT_PASSWORD_URL,
  () => new HttpResponse(null, { status: 204 }),
);

const resetPasswordSuccessHandler = http.post(
  RESET_PASSWORD_URL,
  () => new HttpResponse(null, { status: 204 }),
);

const invalidResetTokenHandler = http.post(RESET_PASSWORD_URL, () =>
  HttpResponse.json(
    {
      statusCode: 400,
      errorCode: "invalid_reset_token",
      message: "Internal reset token details",
    },
    { status: 400 },
  ),
);

const resetPasswordErrorHandler = http.post(RESET_PASSWORD_URL, () =>
  HttpResponse.json(
    { statusCode: 500, message: "Internal server details" },
    { status: 500 },
  ),
);

type PasswordResetPreviewProps =
  | { screen: "forgot-password" }
  | { screen: "new-password"; token: string }
  | { screen: "invalid-link" };

function PasswordResetPreview(props: PasswordResetPreviewProps) {
  const [queryClient] = useState(() => {
    const client = new QueryClient({
      defaultOptions: {
        mutations: { retry: false },
        queries: { retry: false, staleTime: Infinity },
      },
    });
    client.setQueryData(sessionQueryKey, null);
    return client;
  });
  let screen: ReactNode;
  if (props.screen === "forgot-password") {
    screen = <ForgotPasswordScreen />;
  } else if (props.screen === "new-password") {
    screen = <PasswordResetScreen state={props.screen} token={props.token} />;
  } else {
    screen = <PasswordResetScreen state={props.screen} />;
  }

  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <AuthLayout params={Promise.resolve({})}>{screen}</AuthLayout>
          <Toaster />
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

const meta = {
  title: "Auth/Password reset",
  component: PasswordResetPreview,
  parameters: { layout: "fullscreen", nextjs: { appDirectory: true } },
} satisfies Meta<typeof PasswordResetPreview>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ForgotPassword: Story = {
  args: { screen: "forgot-password" },
  loaders: [createMswLoader(guestSessionHandler, forgotPasswordSuccessHandler)],
};

export const NewPassword: Story = {
  args: { screen: "new-password", token: "storybook-token" },
  loaders: [createMswLoader(guestSessionHandler, resetPasswordSuccessHandler)],
};

export const InvalidLink: Story = {
  args: { screen: "invalid-link" },
  loaders: [createMswLoader(guestSessionHandler)],
};

export const InvalidTokenResponse: Story = {
  args: { screen: "new-password", token: "invalid-storybook-token" },
  loaders: [createMswLoader(guestSessionHandler, invalidResetTokenHandler)],
};

export const RequestError: Story = {
  args: { screen: "new-password", token: "storybook-token" },
  loaders: [createMswLoader(guestSessionHandler, resetPasswordErrorHandler)],
};
