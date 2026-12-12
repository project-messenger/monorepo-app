import type { Metadata } from "next";

import { Container } from "@/shared/ui/container";
import { Typography } from "@/shared/ui/typography";

import { PAGE_HEADING, PAGE_TITLE } from "../model/create-project-form";
import { CreateProjectAccess } from "./create-project-access";

export const metadata: Metadata = { title: PAGE_TITLE };

type CreateProjectPageProps = {
  workspaceId: string;
};

function CreateProjectPage(props: CreateProjectPageProps) {
  const { workspaceId } = props;

  return (
    <div className="flex flex-col">
      <div className="border-b border-border-subtle bg-card">
        <Container className="py-6 lg:py-8">
          <Typography as="h1">{PAGE_TITLE}</Typography>
        </Container>
      </div>

      <Container className="flex flex-col gap-6 py-6 lg:py-8">
        <Typography as="h2" variant="heading-section">
          {PAGE_HEADING}
        </Typography>

        <CreateProjectAccess workspaceId={workspaceId} />
      </Container>
    </div>
  );
}

export { CreateProjectPage };
export type { CreateProjectPageProps };
