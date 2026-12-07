import { Typography } from "@/shared/ui/typography";
import { cn } from "@/shared/lib/utils";

type MemberIdentityProps = {
  name: string;
  email: string;
  isCurrentUser?: boolean;
  className?: string;
};

/** Имя и почта участника — первая колонка списка и карточки на мобильном. */
function MemberIdentity(props: MemberIdentityProps) {
  const { name, email, isCurrentUser = false, className } = props;

  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      <Typography as="span" className="truncate">
        {name}
        {isCurrentUser ? (
          <span className="text-muted-foreground"> · вы</span>
        ) : null}
      </Typography>
      <Typography
        as="span"
        variant="body-small"
        className="truncate text-muted-foreground"
      >
        {email}
      </Typography>
    </div>
  );
}

export { MemberIdentity };
export type { MemberIdentityProps };
