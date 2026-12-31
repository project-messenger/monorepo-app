import type { ReactNode } from "react";

import { Typography } from "@/shared/ui/typography";

function AuthHeader({
  title,
  description,
}: {
  title: string;
  description?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 not-last:mb-10">
      <Typography as="h1" variant="heading-auth">
        {title}
      </Typography>
      {description && (
        <Typography variant="body-landing" className="text-muted-foreground">
          {description}
        </Typography>
      )}
    </div>
  );
}

export { AuthHeader };
