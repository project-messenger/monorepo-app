import { cva } from "class-variance-authority";
import { ArrowRightIcon } from "lucide-react";

import { Button } from "@/shared/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupTextarea,
} from "@/shared/ui/input-group";

import { MessageComposerToolbar } from "./message-composer-toolbar";

const sendButtonVariants = cva("ml-auto", {
  variants: {
    variant: {
      direct: "",
      thread: "w-11 px-0",
    },
  },
});

type MessageComposerProps = {
  placeholder: string;
  variant?: "direct" | "thread";
};

/** Поле ввода и отправки сообщения. */
function MessageComposer(props: MessageComposerProps) {
  const { placeholder, variant = "direct" } = props;

  return (
    <InputGroup
      variant="app"
      className="min-h-24 shrink-0 rounded-sm has-disabled:bg-input-background has-disabled:opacity-100 dark:has-disabled:bg-input-background"
    >
      <InputGroupTextarea
        placeholder={placeholder}
        aria-label={placeholder}
        className="max-h-40 min-h-0 px-3 py-3"
      />

      <InputGroupAddon
        align="block-end"
        className="shrink-0 flex-wrap justify-between px-3 pt-0 pb-3"
      >
        <MessageComposerToolbar variant={variant} />

        <Button
          type="button"
          size="app"
          className={sendButtonVariants({ variant })}
          aria-label="Отправить сообщение"
          disabled
        >
          {variant === "direct" && "Отправить"}
          <ArrowRightIcon aria-hidden />
        </Button>
      </InputGroupAddon>
    </InputGroup>
  );
}

export { MessageComposer };
