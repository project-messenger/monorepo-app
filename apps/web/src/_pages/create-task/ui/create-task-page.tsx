"use client";

import { Typography } from "@/shared/ui/typography";

import { NON_MEMBER_TEXT, PAGE_TITLE, SUBTITLE } from "../config/create-task";
import { useCreateTaskPageData } from "../model/use-create-task-page-data";
import { ProjectBreadcrumbs, ProjectMemberContent } from "@/entities/project";
import { CreateTaskContent } from "./create-task-content";

export type CreateTaskPageProps = { workspaceId: string; projectId: string };

export function CreateTaskPage({
  workspaceId,
  projectId,
}: CreateTaskPageProps) {
  const model = useCreateTaskPageData(workspaceId, projectId);
  const projectHintText = model.projectHintText;
  return (
    <div className="flex flex-col bg-background pb-8">
      <div className="bg-card">
        <div className="flex flex-col gap-1 px-4 pt-4 pb-2 sm:px-6 lg:px-8">
          <ProjectBreadcrumbs
            workspaceLabel={model.workspaceLabel}
            projectLabel={model.projectName}
            projectHref={model.projectHref}
            currentLabel={PAGE_TITLE}
          />
          <Typography as="h1" variant="heading-page">
            {PAGE_TITLE}
          </Typography>
        </div>
      </div>
      <div className="px-4 pt-8 sm:px-6 lg:px-8">
        <Typography as="h2" variant="heading-section">
          {SUBTITLE}
        </Typography>
        {projectHintText !== null && (
          <Typography
            as="p"
            variant="body"
            className="mt-1.5 text-muted-foreground"
          >
            {projectHintText}
          </Typography>
        )}
        <ProjectMemberContent model={model} nonMemberText={NON_MEMBER_TEXT}>
          <CreateTaskContent model={model} />
        </ProjectMemberContent>
      </div>
    </div>
  );
}
