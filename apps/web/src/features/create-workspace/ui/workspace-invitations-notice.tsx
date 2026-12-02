import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { workspaceForms } from "../config/workspace-forms";

export function WorkspaceInvitationsNotice({
  count,
  href,
}: {
  count: number;
  href?: string;
}) {
  const pluralCategory = new Intl.PluralRules("ru").select(count);

  return (
    <aside
      aria-label="Входящие приглашения"
      className="rounded-md border border-primary/40 bg-secondary px-3 py-2.5 text-secondary-foreground"
      role="status"
    >
      <p className="text-label-field font-semibold">
        Вас пригласили в {count} {workspaceForms[pluralCategory]}
      </p>
      {href && (
        <Link
          className="mt-1 inline-flex items-center gap-1 text-caption text-primary hover:underline"
          href={href}
        >
          Посмотреть приглашения
          <ArrowRight aria-hidden="true" className="size-3" />
        </Link>
      )}
    </aside>
  );
}
