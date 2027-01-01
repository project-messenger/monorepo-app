import { cva } from "class-variance-authority";
import { ArrowRightIcon } from "lucide-react";
import { useId, type KeyboardEvent } from "react";
import { Typography } from "@/shared/ui/typography";
import { Spinner } from "@/shared/ui/spinner";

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
  value?: string;
  onValueChange?: (value: string) => void;
  onSend?: () => void;
  canSend?: boolean;
  disabled?: boolean;
  isSending?: boolean;
  validationError?: string;
  onBlur?: () => void;
};

/** Поле ввода и отправки сообщения. */
function MessageComposer(props: MessageComposerProps) {
  const {
    placeholder,
    variant = "direct",
    value,
    onValueChange,
    onSend,
    canSend = false,
    disabled = false,
    isSending = false,
    validationError,
    onBlur,
  } = props;

  const errorId = useId();
  const isSendDisabled = disabled || !canSend || !onSend;

  function handleSend() {
    if (!isSendDisabled) {
      onSend?.();
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      !onSend
    ) {
      return;
    }

    event.preventDefault();

    if (!event.repeat) {
      handleSend();
    }
  }

  return (
    <>
      <InputGroup
        variant="app"
        className="min-h-24 shrink-0 rounded-sm has-disabled:bg-input-background has-disabled:opacity-100 dark:has-disabled:bg-input-background"
      >
        <InputGroupTextarea
          placeholder={placeholder}
          aria-label={placeholder}
          value={value}
          onChange={(event) => onValueChange?.(event.target.value)}
          onBlur={onBlur}
          onKeyDown={handleKeyDown}
          disabled={disabled}
          aria-invalid={!!validationError}
          aria-describedby={validationError ? errorId : undefined}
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
            aria-busy={isSending}
            disabled={isSendDisabled}
            onClick={handleSend}
          >
            {variant === "direct" && "Отправить"}

            {isSending ? (
              <Spinner aria-hidden="true" />
            ) : (
              <ArrowRightIcon aria-hidden />
            )}
          </Button>
        </InputGroupAddon>
      </InputGroup>

      {validationError && (
        <Typography
          id={errorId}
          role="alert"
          variant="body-small"
          className="text-destructive"
        >
          {validationError}
        </Typography>
      )}
    </>
  );
}

export { MessageComposer };
