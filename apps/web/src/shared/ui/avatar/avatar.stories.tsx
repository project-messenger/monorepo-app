import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Avatar, AvatarFallback, AvatarImage } from "./avatar";

const meta = {
  title: "UI/Avatar",
  component: Avatar,
  args: {
    size: "default",
    children: <AvatarFallback>МВ</AvatarFallback>,
  },
  argTypes: {
    size: {
      control: "select",
      options: ["sm", "default", "lg"],
    },
  },
} satisfies Meta<typeof Avatar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Small: Story = {
  args: { size: "sm" },
};

export const Large: Story = {
  args: { size: "lg" },
};

export const WithoutImage: Story = {
  args: {
    children: (
      <>
        <AvatarImage alt="Максим Волков" />
        <AvatarFallback>МВ</AvatarFallback>
      </>
    ),
  },
};

export const AllSizes: Story = {
  render: () => (
    <div className="flex items-center gap-4">
      <Avatar size="sm">
        <AvatarFallback>МВ</AvatarFallback>
      </Avatar>

      <Avatar size="default">
        <AvatarFallback>МВ</AvatarFallback>
      </Avatar>

      <Avatar size="lg">
        <AvatarFallback>МВ</AvatarFallback>
      </Avatar>
    </div>
  ),
};

export const DarkTheme: Story = {
  decorators: [
    (Story) => (
      <div className="dark rounded-lg bg-background p-6">
        <Story />
      </div>
    ),
  ],
};
