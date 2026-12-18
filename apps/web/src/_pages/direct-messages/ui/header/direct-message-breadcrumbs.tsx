import { Typography } from "@/shared/ui/typography";

import { PAGE_TITLE } from "../../config/page-title";

type DirectMessageBreadcrumbsProps = {
  workspaceName?: string;
};

/** Информационный путь к разделу личных переписок. */
function DirectMessageBreadcrumbs(props: DirectMessageBreadcrumbsProps) {
  const { workspaceName } = props;

  return (
    <Typography
      as="p"
      variant="caption"
      className="wrap-break-word text-muted-foreground"
    >
      {workspaceName && `${workspaceName} / `}
      {PAGE_TITLE}
    </Typography>
  );
}

export { DirectMessageBreadcrumbs };
