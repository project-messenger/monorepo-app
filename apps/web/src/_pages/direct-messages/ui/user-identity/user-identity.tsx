import type { ReactNode } from "react";
import { cva } from "class-variance-authority";

import { getInitials } from "@/shared/lib/get-initials";
import { Avatar, AvatarFallback } from "@/shared/ui/avatar";
import { Typography } from "@/shared/ui/typography";

const userIdentityVariants = cva("flex min-w-0 gap-3", {
  variants: {
    variant: {
      header: "items-center",
      message: "items-start",
    },
  },
});

type UserIdentityProps = {
  name: string;
  variant: "header" | "message";
  meta?: ReactNode;
  children?: ReactNode;
};

/** Аватар, имя и дополнительная информация о пользователе. */
function UserIdentity(props: UserIdentityProps) {
  const { name, variant, meta, children } = props;

  const isHeader = variant === "header";

  return (
    <div className={userIdentityVariants({ variant })}>
      <Avatar size={isHeader ? "lg" : "default"} aria-hidden>
        <AvatarFallback>{getInitials(name)}</AvatarFallback>
      </Avatar>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-start justify-between gap-2">
          <Typography
            as={isHeader ? "h1" : "span"}
            variant={isHeader ? "heading-page" : "label-field"}
            className="min-w-0 flex-1 wrap-break-word"
          >
            {name}
          </Typography>

          {meta && <div className="shrink-0">{meta}</div>}
        </div>

        {children}
      </div>
    </div>
  );
}

export { UserIdentity };
