import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "./dialog";

describe("Dialog", () => {
  it("открывает и закрывает диалог", async () => {
    const user = userEvent.setup();

    render(
      <Dialog>
        <DialogTrigger>Открыть</DialogTrigger>

        <DialogContent>
          <DialogTitle>Диалог</DialogTitle>
          <DialogDescription>Описание диалога</DialogDescription>
        </DialogContent>
      </Dialog>,
    );

    await user.click(screen.getByRole("button", { name: "Открыть" }));

    expect(await screen.findByRole("dialog", { name: "Диалог" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("скрывает крестик при showCloseButton=false", () => {
    render(
      <Dialog defaultOpen>
        <DialogContent showCloseButton={false}>
          <DialogTitle>Диалог</DialogTitle>
          <DialogDescription>Описание диалога</DialogDescription>
        </DialogContent>
      </Dialog>,
    );

    expect(screen.getByRole("dialog")).toBeVisible();

    expect(
      screen.queryByRole("button", { name: "Close" }),
    ).not.toBeInTheDocument();
  });

  it("блокирует крестик при closeButtonDisabled=true", async () => {
    const user = userEvent.setup();

    render(
      <Dialog defaultOpen>
        <DialogContent closeButtonDisabled>
          <DialogTitle>Диалог</DialogTitle>
          <DialogDescription>Описание диалога</DialogDescription>
        </DialogContent>
      </Dialog>,
    );

    const closeButton = screen.getByRole("button", { name: "Close" });

    expect(closeButton).toBeDisabled();

    await user.click(closeButton);

    expect(screen.getByRole("dialog")).toBeVisible();
  });

  it.each([
    [false, 1],
    [true, 2],
  ] as const)(
    "отображает фон вложенного диалога при forceRenderBackdrop=%s",
    async (forceRenderBackdrop, expectedCount) => {
      const user = userEvent.setup();

      render(
        <Dialog defaultOpen>
          <DialogContent>
            <DialogTitle>Первый диалог</DialogTitle>
            <DialogDescription>Первое окно</DialogDescription>

            <Dialog>
              <DialogTrigger>Открыть вложенный диалог</DialogTrigger>

              <DialogContent forceRenderBackdrop={forceRenderBackdrop}>
                <DialogTitle>Вложенный диалог</DialogTitle>
                <DialogDescription>Второе окно</DialogDescription>
              </DialogContent>
            </Dialog>
          </DialogContent>
        </Dialog>,
      );

      await user.click(
        screen.getByRole("button", {
          name: "Открыть вложенный диалог",
        }),
      );

      expect(
        await screen.findByRole("dialog", {
          name: "Вложенный диалог",
        }),
      ).toBeVisible();

      await waitFor(() => {
        expect(
          document.querySelectorAll('[data-slot="dialog-overlay"]'),
        ).toHaveLength(expectedCount);
      });
    },
  );
});
