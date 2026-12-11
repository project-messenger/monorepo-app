import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { mswLoader } from "../../../.storybook/msw-loader";
import { EmailVerification } from "@/features/auth";
import { Toaster } from "@/shared/ui/sonner";

import { AuthLayout } from "./auth-layout";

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
          <AuthLayout params={Promise.resolve({})}>
            <EmailVerification
              email="anna@orbital.team"
              password="example-password"
              onBack={() => undefined}
              onVerified={() => undefined}
            />
          </AuthLayout>
          <Toaster />
        </>
      </QueryClientProvider>
    </ThemeProvider>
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
