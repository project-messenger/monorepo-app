"use client";

import NextLink from "next/link";

import { Button } from "@/shared/ui/button";
import { Typography } from "@/shared/ui/typography";

import {
  CREATE_TASK_LABEL,
  NON_MEMBER_TEXT,
  PAGE_TITLE,
} from "../config/project-tasks";
import { useProjectTasksPageData } from "../model/use-project-tasks-page-data";
import { ProjectBreadcrumbs, ProjectMemberContent } from "@/entities/project";
import { ProjectTasksContent } from "./project-tasks-content";

export type ProjectTasksPageProps = { workspaceId: string; projectId: string };

export function ProjectTasksPage(props: ProjectTasksPageProps) {
  const model = useProjectTasksPageData(props.workspaceId, props.projectId);
  const isProjectMember = model.isProjectMember;
  return (
    <div className="flex flex-col bg-background pb-8">
      <div className="bg-card">
        <div className="flex flex-col gap-2 px-4 pt-4 pb-2 sm:px-6 lg:px-8">
          <ProjectBreadcrumbs
            workspaceLabel={model.workspaceLabel}
            projectLabel={model.projectName}
            projectHref={model.projectHref}
            currentLabel={PAGE_TITLE}
          />
          <div className="flex flex-wrap items-center justify-between gap-4">
            <Typography as="h1" variant="heading-page">
              {PAGE_TITLE}
            </Typography>
            {isProjectMember && (
              <Button
                variant="default"
                size="app"
                nativeButton={false}
                render={<NextLink href={model.createTaskHref} role="link" />}
              >
                {CREATE_TASK_LABEL}
              </Button>
            )}
          </div>
        </div>
      </div>
      <div className="px-4 pt-8 sm:px-6 lg:px-8">
        <ProjectMemberContent model={model} nonMemberText={NON_MEMBER_TEXT}>
          <ProjectTasksContent model={model} />
        </ProjectMemberContent>
      </div>
    </div>
  );
}
