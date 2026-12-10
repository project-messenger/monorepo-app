import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { SingleSelect } from "./single-select";

const options = [
  { value: "all", label: "Все участники" },
  { value: "me", label: "Только я" },
  { value: "invited", label: "Приглашённые" },
];

const meta = {
  title: "shared/ui/SingleSelect",
  component: SingleSelect,
  argTypes: {
    variant: {
      control: "select",
      options: ["default", "app", "settings", "inline"],
    },
  },
  args: {
    options,
    "aria-label": "Участники",
    placeholder: "Выберите",
  },
} satisfies Meta<typeof SingleSelect>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { defaultValue: "all" },
};

export const Inline: Story = {
  args: { defaultValue: "all", variant: "inline" },
};

export const Invalid: Story = {
  args: { invalid: true },
};
