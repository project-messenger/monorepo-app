import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { ThemeProvider } from "@/_app/api/theme-provider";
import { PasswordResetScreen } from "@/features/auth";

import { AuthLayout } from "./auth-layout";

function PasswordResetPreview(
  props: { state: "new-password"; token: string } | { state: "invalid-link" },
) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { mutations: { retry: false } },
      }),
  );

  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
      <QueryClientProvider client={queryClient}>
        <AuthLayout params={Promise.resolve({})} withGuestGuard={false}>
          {props.state === "new-password" ? (
            <PasswordResetScreen state={props.state} token={props.token} />
          ) : (
            <PasswordResetScreen state={props.state} />
          )}
        </AuthLayout>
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

export const NewPassword: Story = {
  args: { state: "new-password", token: "storybook-token" },
};
export const InvalidLink: Story = { args: { state: "invalid-link" } };
