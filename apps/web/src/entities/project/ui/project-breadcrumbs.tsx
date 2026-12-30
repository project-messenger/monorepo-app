import { Link } from "@/shared/ui/link";
import { Typography } from "@/shared/ui/typography";

const SEPARATOR = "/";

export type ProjectBreadcrumbsProps = {
  workspaceLabel: string;
  projectLabel: string;
  projectHref: string;
  currentLabel: string;
};

export function ProjectBreadcrumbs({
  workspaceLabel,
  projectLabel,
  projectHref,
  currentLabel,
}: ProjectBreadcrumbsProps) {
  return (
    <nav aria-label="Хлебные крошки">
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
