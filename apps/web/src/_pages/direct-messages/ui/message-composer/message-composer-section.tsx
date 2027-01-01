import { Typography } from "@/shared/ui/typography";

import type { useDirectMessageComposer } from "../../model/composer/direct-message-composer/use-direct-message-composer";
import { getMessageSendError } from "../../model/errors/error-messages";
import { DirectMessageConnectionStatus } from "../body/connection-status";
import { DirectMessageSendError } from "../errors/direct-message-send-error";
import { MessageComposer } from "./message-composer";

type MessageComposerSectionProps = {
  composer: ReturnType<typeof useDirectMessageComposer>;
  canWrite: boolean;
  variant?: "direct" | "thread";
  readOnlyMessage?: string;
};

/** Общая область ввода сообщения, ошибок и состояния отправки. */
function MessageComposerSection(props: MessageComposerSectionProps) {
  const {
    composer,
    canWrite,
    variant = "direct",
    readOnlyMessage = "Переписка доступна только для чтения.",
  } = props;

  const sendError =
    composer.sendState?.status === "sending"
      ? undefined
      : getMessageSendError(composer.sendState, !!composer.pendingMessage);

  return (
    <div className="flex flex-col gap-2">
      <DirectMessageConnectionStatus
        className={variant === "thread" ? "xl:hidden" : undefined}
      />

      {!canWrite && (
        <Typography variant="body-small" className="text-muted-foreground">
          {readOnlyMessage}
        </Typography>
      )}

      {sendError && (
        <DirectMessageSendError
          message={sendError}
          pendingText={composer.pendingMessage?.payload.text}
          canRetry={composer.canRetry}
          onRetry={() => void composer.handleRetry()}
          canDiscard={composer.canDiscard}
          onDiscard={composer.handleDiscard}
        />
      )}

      <MessageComposer
        variant={variant}
        placeholder={variant === "thread" ? "Ответить в ветке…" : "Сообщение…"}
        value={composer.draft}
        onValueChange={composer.handleDraftChange}
        onBlur={composer.stopTyping}
        onSend={() => void composer.handleSend()}
        canSend={composer.canSend}
        disabled={!composer.isReady || composer.isSending || !canWrite}
        isSending={composer.isSending}
        validationError={composer.validationError}
      />
    </div>
  );
}

export { MessageComposerSection };
