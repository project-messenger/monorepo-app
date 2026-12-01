import { Typography } from "@/shared/ui/typography";

export function WorkspaceOwnerRole() {
  return (
    <section aria-labelledby="workspace-role-heading" className="mt-6">
      <Typography as="p" variant="caption" className="text-muted-foreground">
        Ваша роль
      </Typography>
      <Typography
        as="h2"
        id="workspace-role-heading"
        variant="label-button"
        className="mt-1"
      >
        Владелец пространства
      </Typography>
      <Typography
        as="p"
        variant="body-small"
        className="mt-2 text-muted-foreground"
      >
        Вы управляете участниками и назначаете администраторов.
      </Typography>
    </section>
  );
}
