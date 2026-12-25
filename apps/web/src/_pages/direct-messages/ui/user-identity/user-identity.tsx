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
      "incoming-message": "items-start",
      "outgoing-message": "flex-row-reverse items-start",
    },
  },
});

const userIdentityContentVariants = cva("flex min-w-0 flex-1 flex-col", {
  variants: {
    variant: {
      header: "",
      message: "",
      "incoming-message": "rounded-lg bg-muted px-3 py-2",
      "outgoing-message": "rounded-lg bg-primary/15 px-3 py-2",
    },
  },
});

type UserIdentityProps = {
  name: string;
  variant: "header" | "message" | "incoming-message" | "outgoing-message";
  meta?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
};

/** Аватар, имя и дополнительная информация о пользователе. */
function UserIdentity(props: UserIdentityProps) {
  const { name, variant, meta, actions, children } = props;
  const isHeader = variant === "header";
  const isBubble =
    variant === "incoming-message" || variant === "outgoing-message";

  return (
    <div className={userIdentityVariants({ variant })}>
      <Avatar size={isHeader ? "lg" : "default"} aria-hidden>
        <AvatarFallback>{getInitials(name)}</AvatarFallback>
      </Avatar>

      <div className={userIdentityContentVariants({ variant })}>
        <div className="flex items-start justify-between gap-2">
          <Typography
            as={isHeader ? "h1" : "span"}
            variant={isHeader ? "heading-page" : "label-field"}
            className="min-w-0 flex-1 wrap-break-word"
          >
            {name}
          </Typography>

          {!isBubble && meta && <div className="shrink-0">{meta}</div>}
          {actions && <div className="shrink-0">{actions}</div>}
        </div>

        {children}

        {isBubble && meta && <div className="mt-1 self-end">{meta}</div>}
      </div>
    </div>
  );
}

export { UserIdentity };
