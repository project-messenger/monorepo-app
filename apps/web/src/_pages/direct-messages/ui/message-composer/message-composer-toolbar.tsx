import {
  AtSignIcon,
  BoldIcon,
  CodeXmlIcon,
  ItalicIcon,
  ListIcon,
} from "lucide-react";

import { InputGroupButton } from "@/shared/ui/input-group";

type MessageComposerToolbarProps = {
  variant: "direct" | "thread";
};

/** Панель инструментов поля сообщения. */
function MessageComposerToolbar(props: MessageComposerToolbarProps) {
  const { variant } = props;

  return (
    <div className="flex flex-wrap items-center gap-1">
      {variant === "direct" && (
        <>
          <InputGroupButton size="icon-xs" aria-label="Полужирный" disabled>
            <BoldIcon aria-hidden />
          </InputGroupButton>

          <InputGroupButton size="icon-xs" aria-label="Курсив" disabled>
            <ItalicIcon aria-hidden />
          </InputGroupButton>

          <InputGroupButton size="icon-xs" aria-label="Список" disabled>
            <ListIcon aria-hidden />
          </InputGroupButton>

          <InputGroupButton size="xs" className="text-caption-small" disabled>
            Ссылка
          </InputGroupButton>

          <InputGroupButton size="icon-xs" aria-label="Код" disabled>
            <CodeXmlIcon aria-hidden />
          </InputGroupButton>
        </>
      )}

      <InputGroupButton size="xs" className="text-caption-small" disabled>
        + Файл
      </InputGroupButton>

      <InputGroupButton size="icon-xs" aria-label="Упоминание" disabled>
        <AtSignIcon aria-hidden />
      </InputGroupButton>
    </div>
  );
}

export { MessageComposerToolbar };
