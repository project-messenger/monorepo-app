import { EllipsisIcon } from "lucide-react";

import type { DirectMessageUser } from "@/shared/api";
import { Button } from "@/shared/ui/button";
import { Typography } from "@/shared/ui/typography";

import { DirectMessageBreadcrumbs } from "./direct-message-breadcrumbs";
import { DirectMessageSearch } from "./direct-message-search";
import { UserIdentity } from "../user-identity/user-identity";

type DirectMessageHeaderProps = {
  workspaceName?: string;
  otherUser: DirectMessageUser;
};

/** Шапка личной переписки. */
function DirectMessageHeader(props: DirectMessageHeaderProps) {
  const { workspaceName, otherUser } = props;

  return (
    <header className="flex flex-col gap-3 border-b border-border-subtle bg-card px-4 py-4 sm:px-6 md:flex-row md:items-center md:justify-between">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <DirectMessageBreadcrumbs workspaceName={workspaceName} />

        <UserIdentity name={otherUser.name} variant="header">
          <div className="flex items-center gap-1">
            <span
              aria-hidden
              className="size-2 shrink-0 rounded-full bg-primary"
            />

            <Typography as="span" variant="caption" className="text-primary">
              {otherUser.isMember ? "В сети" : "Не состоит в пространстве"}
            </Typography>
          </div>
        </UserIdentity>
      </div>

      <div className="flex items-center gap-2 md:shrink-0 md:gap-4.5">
        <div className="min-w-0 flex-1 md:w-50 md:flex-none">
          <DirectMessageSearch />
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Дополнительные действия"
          disabled
        >
          <EllipsisIcon aria-hidden />
        </Button>
      </div>
    </header>
  );
}

export { DirectMessageHeader };
