import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { EllipsisIcon } from "lucide-react";

import { Button } from "@/shared/ui/button";

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./tooltip";

const meta = {
  title: "UI/Tooltip",
  component: Tooltip,
  parameters: {
    layout: "centered",
  },
  render: (args) => (
    <TooltipProvider>
      <Tooltip {...args}>
        <TooltipTrigger
          render={<Button variant="ghost" size="icon-sm" />}
          aria-label="Действия"
        >
          <EllipsisIcon aria-hidden />
        </TooltipTrigger>

        <TooltipContent>Действия</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  ),
} satisfies Meta<typeof Tooltip>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};
