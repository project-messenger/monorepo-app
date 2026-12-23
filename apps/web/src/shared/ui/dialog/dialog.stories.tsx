import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import type { ComponentProps } from "react";

import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./dialog";

function renderDialog(
  args: ComponentProps<typeof Dialog>,
  contentProps?: Pick<
    ComponentProps<typeof DialogContent>,
    "showCloseButton" | "closeButtonDisabled"
  >,
) {
  return (
    <Dialog {...args}>
      <DialogTrigger render={<Button variant="outline" />}>
        Открыть диалог
      </DialogTrigger>

      <DialogContent {...contentProps}>
        <DialogHeader>
          <DialogTitle>Удалить задачу?</DialogTitle>
          <DialogDescription>
            Действие нельзя отменить. Задача и её история будут удалены.
          </DialogDescription>
        </DialogHeader>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            Отмена
          </DialogClose>

          <Button variant="destructive">Удалить</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function renderNestedDialog(forceRenderBackdrop: boolean) {
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" />}>
        Открыть первый диалог
      </DialogTrigger>

      <DialogContent>
        <DialogHeader>
          <DialogTitle>Первый диалог</DialogTitle>
          <DialogDescription>
            Откройте вложенное модальное окно.
          </DialogDescription>
        </DialogHeader>

        <Dialog>
          <DialogTrigger render={<Button variant="outline" />}>
            Открыть вложенный диалог
          </DialogTrigger>

          <DialogContent forceRenderBackdrop={forceRenderBackdrop}>
            <DialogHeader>
              <DialogTitle>Вложенный диалог</DialogTitle>
              <DialogDescription>
                {forceRenderBackdrop
                  ? "Фоновый слой отображается принудительно."
                  : "Стандартное поведение вложенного диалога."}
              </DialogDescription>
            </DialogHeader>

            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>
                Закрыть
              </DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}

const meta = {
  title: "UI/Dialog",
  component: Dialog,
  render: (args) => renderDialog(args),
} satisfies Meta<typeof Dialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Open: Story = {
  args: { defaultOpen: true },
};

export const WithoutCloseButton: Story = {
  render: (args) => renderDialog(args, { showCloseButton: false }),
};

export const DisabledCloseButton: Story = {
  render: (args) => renderDialog(args, { closeButtonDisabled: true }),
};

export const NestedDialog: Story = {
  render: () => renderNestedDialog(false),
};

export const NestedDialogWithBackdrop: Story = {
  render: () => renderNestedDialog(true),
};
