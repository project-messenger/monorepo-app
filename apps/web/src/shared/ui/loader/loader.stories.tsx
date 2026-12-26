import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Loader } from "./loader";

const meta = {
  title: "UI/Loader",
  component: Loader,
  argTypes: {
    size: { control: "select", options: ["xs", "sm", "md"] },
    label: { control: "text" },
  },
} satisfies Meta<typeof Loader>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Compact: Story = { args: { size: "xs" } };

export const Large: Story = { args: { size: "md" } };

export const InSidebar: Story = {
  args: { size: "xs", className: "py-1.5 text-sidebar-primary" },
  decorators: [
    (Story) => (
      <div className="flex w-60 justify-center rounded-lg bg-sidebar p-2">
        <Story />
      </div>
    ),
  ],
};
