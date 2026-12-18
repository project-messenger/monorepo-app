import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { ThemeProvider } from "next-themes";

import { PasswordResetScreen } from "@/features/auth";

import { AuthLayout } from "./auth-layout";

function PasswordResetPreview(
  props: { state: "new-password"; token: string } | { state: "invalid-link" },
) {
  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
      <AuthLayout params={Promise.resolve({})}>
        {props.state === "new-password" ? (
          <PasswordResetScreen state={props.state} token={props.token} />
        ) : (
          <PasswordResetScreen state={props.state} />
        )}
      </AuthLayout>
    </ThemeProvider>
  );
}

const meta = {
  title: "Auth/Password reset",
  component: PasswordResetPreview,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof PasswordResetPreview>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NewPassword: Story = {
  args: { state: "new-password", token: "storybook-token" },
};
export const InvalidLink: Story = { args: { state: "invalid-link" } };
