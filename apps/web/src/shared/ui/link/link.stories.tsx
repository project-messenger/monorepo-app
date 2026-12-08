import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Link } from "./link";

const meta = {
  title: "UI/Link",
  component: Link,
  args: { href: "#", children: "Link" },
  argTypes: {
    variant: { control: "select", options: ["muted", "inline", "sidebar"] },
  },
} satisfies Meta<typeof Link>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Muted: Story = {};
export const Inline: Story = { args: { variant: "inline" } };
export const Sidebar: Story = { args: { variant: "sidebar" } };
export const External: Story = {
  args: {
    href: "https://example.com",
    target: "_blank",
    rel: "noopener noreferrer",
  },
};
