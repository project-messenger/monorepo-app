import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Typography } from "@/shared/ui/typography";

import { UserIdentity } from "./user-identity";

const meta = {
  title: "Pages/Direct Messages/User Identity",
  component: UserIdentity,
  parameters: {
    layout: "centered",
  },
  args: {
    name: "Максим Волков",
    variant: "header",
  },
} satisfies Meta<typeof UserIdentity>;

export default meta;

type Story = StoryObj<typeof meta>;

export const HeaderWithPresence: Story = {
  render: (args) => (
    <UserIdentity {...args}>
      <div className="flex items-center gap-1">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-primary" />

        <Typography as="span" variant="caption" className="text-primary">
          В сети
        </Typography>
      </div>
    </UserIdentity>
  ),
};
