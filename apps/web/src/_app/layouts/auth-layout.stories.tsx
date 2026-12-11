import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { EmailVerification, useEmailVerification } from "@/features/auth";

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
    <QueryClientProvider client={queryClient}>
      <VerificationStateContent />
    </QueryClientProvider>
  );
}

function VerificationStateContent() {
  const state = useEmailVerification({
    email: EMAIL,
    password: "",
    onVerified: () => undefined,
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
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof EmailVerificationPreview>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
