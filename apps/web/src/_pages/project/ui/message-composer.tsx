"use client";

import { useState } from "react";

import { Field, FieldLabel } from "@/shared/ui/field";
import { Button } from "@/shared/ui/button";
import { Spinner } from "@/shared/ui/spinner";
import { Textarea } from "@/shared/ui/textarea";
import { Typography } from "@/shared/ui/typography";

import { MESSAGES_TEXTS, validateMessageText } from "../model/messages";
import { useChatSend } from "../model/use-chat-send";

type MessageComposerProps = {
  conversationId: string;
  parentId?: string;
  label?: string;
  placeholder?: string;
  inputId: string;
};

function MessageComposer(props: MessageComposerProps) {
  const {
    conversationId,
    parentId,
    label = MESSAGES_TEXTS.composerLabel,
    placeholder = MESSAGES_TEXTS.composerPlaceholder,
    inputId,
  } = props;
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pendingAttempt, setPendingAttempt] = useState<{
    clientId: string;
    text: string;
  } | null>(null);
  const { send, isPending } = useChatSend();

  async function submit() {
    if (isPending) return;
    const validation = validateMessageText(text);
    if (!validation.ok) {
      setError(validation.message);
      return;
    }
    setError(null);
    // A retry of the same text after a lost ack must reuse its clientId so
    // the server never saves the message twice. Changed text is new.
    const clientId =
      pendingAttempt !== null && pendingAttempt.text === validation.text
        ? pendingAttempt.clientId
        : crypto.randomUUID();
    setPendingAttempt({ clientId, text: validation.text });
    const payload = {
      conversationId,
      clientId,
      text: validation.text,
      ...(parentId ? { parentId } : {}),
    };
    const sendError = await send(payload);
    if (sendError) {
      setError(sendError);
      return;
    }
    setPendingAttempt(null);
    setText("");
  }

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
        <Textarea
          id={inputId}
          variant="app"
          rows={2}
          value={text}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          disabled={isPending}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              if (!isPending) void submit();
            }
          }}
        />
      </Field>
      {error && (
        <Typography
          as="p"
          role="alert"
          variant="body-small"
          className="text-destructive"
        >
          {error}
        </Typography>
      )}
      <div className="flex items-center gap-2">
        <Button type="submit" disabled={isPending}>
          {isPending ? MESSAGES_TEXTS.sendingLabel : MESSAGES_TEXTS.sendLabel}
        </Button>
        {isPending && <Spinner aria-hidden />}
      </div>
    </form>
  );
}

export { MessageComposer };
export type { MessageComposerProps };
