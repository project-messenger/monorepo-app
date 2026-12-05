import { Typography } from "@/shared/ui/typography";

const ROLES_INFO_TITLE = "Владелец и администраторы";

const ROLES_INFO_DESCRIPTIONS = [
  "Создают проекты, приглашают и удаляют участников, изменяют роли.",
  "Участник работает в доступных проектах; каналы управляются администраторами проекта.",
] as const;

/** Пояснение о правах ролей под списком участников. */
function RolesInfoBox() {
  return (
    <div className="flex flex-col gap-1 rounded-xl bg-surface-context p-4">
      <Typography as="h3" variant="heading-subsection">
        {ROLES_INFO_TITLE}
      </Typography>
      {ROLES_INFO_DESCRIPTIONS.map((description) => (
        <Typography
          as="p"
          variant="body-small"
          className="text-muted-foreground"
          key={description}
        >
          {description}
        </Typography>
      ))}
    </div>
  );
}

export { RolesInfoBox };
