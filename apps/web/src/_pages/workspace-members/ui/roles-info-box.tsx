import { Typography } from "@/shared/ui/typography";

/** Пояснение о правах ролей под списком участников. */
function RolesInfoBox() {
  return (
    <div className="flex flex-col gap-1 rounded-xl bg-surface-context p-4">
      <Typography as="h3" className="text-heading-subsection">
        Владелец и администраторы
      </Typography>
      <Typography as="p" className="text-body-small text-muted-foreground">
        Создают проекты, приглашают и удаляют участников, изменяют роли.
      </Typography>
      <Typography as="p" className="text-body-small text-muted-foreground">
        Участник работает в доступных проектах; каналы управляются
        администраторами проекта.
      </Typography>
    </div>
  );
}

export { RolesInfoBox };
