import { Link } from "@/shared/ui/link";
import { Typography } from "@/shared/ui/typography";

import { BREADCRUMBS_ARIA_LABEL } from "../config/project-tasks";

const SEPARATOR = "/";

export type ProjectTasksBreadcrumbsProps = {
  workspaceLabel: string;
  projectLabel: string;
  projectHref: string;
  currentLabel: string;
};

export function ProjectTasksBreadcrumbs({
  workspaceLabel,
  projectLabel,
  projectHref,
  currentLabel,
}: ProjectTasksBreadcrumbsProps) {
  return (
    <nav aria-label={BREADCRUMBS_ARIA_LABEL}>
      <div className="flex flex-wrap items-center gap-2">
        <Typography as="span" variant="body" className="text-muted-foreground">
          {workspaceLabel}
        </Typography>
        <Typography
          as="span"
          variant="body"
          className="text-muted-foreground"
          aria-hidden="true"
        >
          {SEPARATOR}
        </Typography>
        <Typography as="span" variant="body" className="text-muted-foreground">
          <Link href={projectHref} variant="muted">
            {projectLabel}
          </Link>
        </Typography>
        <Typography
          as="span"
          variant="body"
          className="text-muted-foreground"
          aria-hidden="true"
        >
          {SEPARATOR}
        </Typography>
        <Typography as="span" variant="body" className="text-muted-foreground">
          {currentLabel}
        </Typography>
      </div>
    </nav>
  );
}
