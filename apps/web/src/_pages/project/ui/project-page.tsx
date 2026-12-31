import NextLink from "next/link";

import { ROUTES } from "@/shared/config";
import { Button } from "@/shared/ui/button";
import { Container } from "@/shared/ui/container";
import { Typography } from "@/shared/ui/typography";

const TITLE = "Проект";
const TEXT = "Страница проекта скоро появится.";
const TASKS_LINK_LABEL = "Задачи";
const NEW_TASK_LINK_LABEL = "Создать задачу";

export type ProjectPageProps = { workspaceId: string; projectId: string };

function ProjectPage({ workspaceId, projectId }: ProjectPageProps) {
  const tasksHref = ROUTES.workspaceProjectTasks(workspaceId, projectId);
  const newTaskHref = ROUTES.workspaceProjectNewTask(workspaceId, projectId);
  return (
    <div className="flex flex-col">
      <div className="border-b border-border-subtle bg-card">
        <Container className="py-6 lg:py-8">
          <Typography as="h1">{TITLE}</Typography>
        </Container>
      </div>
      <Container className="py-6">
        <div className="flex flex-col items-start gap-4">
          <Typography as="p" variant="body" className="text-muted-foreground">
            {TEXT}
          </Typography>
          <div className="flex flex-wrap items-center gap-4">
            <Button
              nativeButton={false}
              render={<NextLink href={tasksHref} role="link" />}
              variant="outline"
              size="app"
            >
              {TASKS_LINK_LABEL}
            </Button>
            <Button
              nativeButton={false}
              render={<NextLink href={newTaskHref} role="link" />}
              variant="default"
              size="app"
            >
              {NEW_TASK_LINK_LABEL}
            </Button>
          </div>
        </div>
      </Container>
    </div>
  );
}

export { ProjectPage };
