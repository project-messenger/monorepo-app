import type { Metadata } from "next";

import { Typography } from "@/shared/ui/typography";

const PAGE_TITLE = "Личные сообщения";

export const metadata: Metadata = { title: PAGE_TITLE };

function DirectMessagePage() {
  return (
    <div className="flex flex-col">
      <div className="border-b border-border-subtle bg-card p-6">
        <Typography as="h1">{PAGE_TITLE}</Typography>
      </div>
    </div>
  );
}

export { DirectMessagePage };
