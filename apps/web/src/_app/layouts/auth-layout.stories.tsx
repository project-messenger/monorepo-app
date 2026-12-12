import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { mswLoader } from "../../../.storybook/msw-loader";
import { EmailVerification, useEmailVerification } from "@/features/auth";
import { Toaster } from "@/shared/ui/sonner";

import { AuthLayout } from "./auth-layout";

const EMAIL = "anna@orbital.team";

function EmailVerificationPreview() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { mutations: { retry: false } },
      }),
  );

  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
      <QueryClientProvider client={queryClient}>
        <>
          <VerificationStateContent />
          <Toaster />
        </>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

function VerificationStateContent() {
  const state = useEmailVerification({
    email: EMAIL,
    password: "example-password",
    onVerified: () => undefined,
  });

  return (
    <AuthLayout params={Promise.resolve({})}>
      <EmailVerification
        email={EMAIL}
        state={state}
        onBack={() => undefined}
      />
    </AuthLayout>
  );
}

const meta = {
  title: "Auth/Email verification",
  component: EmailVerificationPreview,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof EmailVerificationPreview>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { loaders: [mswLoader] };
