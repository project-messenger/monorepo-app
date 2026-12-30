import { Typography } from "@/shared/ui/typography";

/** Разделитель непрочитанных сообщений. */
function UnreadMessageSeparator() {
  return (
    <Typography
      as="div"
      variant="caption"
      className="rounded-sm bg-info-background px-3 py-1 text-info-foreground"
    >
      Новое сообщение
    </Typography>
  );
}

export { UnreadMessageSeparator };
