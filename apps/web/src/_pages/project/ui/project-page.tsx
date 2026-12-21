"use client";

import { useState } from "react";

import { useProjectsControllerFindOne } from "@/shared/api";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Container } from "@/shared/ui/container";
import { Spinner } from "@/shared/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { Typography } from "@/shared/ui/typography";

import { ChannelMessagesPanel } from "./channel-messages-panel";
import { GithubSettingsPanel } from "./github-settings-panel";
import { ProjectTasksPanel } from "./project-tasks-panel";
import {
  PROJECT_PAGE_TEXTS,
  projectLoadErrorMessage,
} from "../model/project-page";

type ProjectTab = "messages" | "tasks" | "github";

type ProjectPageProps = {
  workspaceId: string;
  projectId: string;
  initialInstallationId?: string;
  initialTab?: string;
  githubResult?: string;
};

function isProjectTab(value: string): value is ProjectTab {
  return value === "messages" || value === "tasks" || value === "github";
}

function initialProjectTab(
  tab: string | undefined,
  installationId: string | undefined,
  githubResult: string | undefined,
): ProjectTab {
  if (tab !== undefined && isProjectTab(tab)) return tab;
  if (installationId !== undefined || githubResult) return "github";
  return "messages";
}

function updateTabInUrl(tab: ProjectTab) {
  const url = new URL(window.location.href);
  url.searchParams.set("tab", tab);
  window.history.replaceState(
    null,
    "",
    `${url.pathname}${url.search}${url.hash}`,
  );
}

function ProjectPage(props: ProjectPageProps) {
  const {
    workspaceId,
    projectId,
    initialInstallationId,
    initialTab,
    githubResult,
  } = props;
  const projectQuery = useProjectsControllerFindOne(workspaceId, projectId);
  const [activeTab, setActiveTab] = useState<ProjectTab>(() =>
    initialProjectTab(initialTab, initialInstallationId, githubResult),
  );
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  function selectTab(tab: ProjectTab) {
    setActiveTab(tab);
    updateTabInUrl(tab);
  }

  return (
    <div className="flex flex-col">
      <div className="border-b border-border-subtle bg-card">
        <Container className="flex flex-wrap items-center justify-between gap-4 py-6 lg:py-8">
          <div className="flex flex-col gap-2">
            <Typography as="h1">
              {projectQuery.data?.name ?? PROJECT_PAGE_TEXTS.title}
            </Typography>
            {projectQuery.data && (
              <div className="flex items-center gap-2">
                <Badge variant="secondary">{projectQuery.data.key}</Badge>
              </div>
            )}
          </div>
        </Container>
      </div>

      <Container className="py-6 lg:py-8">
        {projectQuery.isPending && (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Spinner />
            <Typography as="p" variant="body-small">
              Загружаем проект…
            </Typography>
          </div>
        )}
        {projectQuery.isError && (
          <Alert variant="destructive">
            <AlertDescription className="flex flex-col items-start gap-2">
              <span>{projectLoadErrorMessage(projectQuery.error)}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void projectQuery.refetch()}
              >
                Повторить
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {projectQuery.data && (
          <Tabs
            value={activeTab}
            onValueChange={(value) => {
              if (isProjectTab(value)) selectTab(value);
            }}
          >
            <TabsList>
              <TabsTrigger value="messages">Обсуждение</TabsTrigger>
              <TabsTrigger value="tasks">Задачи</TabsTrigger>
              <TabsTrigger value="github">GitHub</TabsTrigger>
            </TabsList>
            <TabsContent value="messages">
              <ChannelMessagesPanel
                workspaceId={workspaceId}
                projectId={projectId}
              />
            </TabsContent>
            <TabsContent value="tasks">
              <ProjectTasksPanel
                workspaceId={workspaceId}
                projectId={projectId}
                selectedTaskId={selectedTaskId}
                onSelectTask={setSelectedTaskId}
              />
            </TabsContent>
            <TabsContent value="github">
              <GithubSettingsPanel
                workspaceId={workspaceId}
                projectId={projectId}
                canManage={projectQuery.data.role === "project_admin"}
                initialInstallationId={initialInstallationId}
                githubResult={githubResult}
              />
            </TabsContent>
          </Tabs>
        )}
      </Container>
    </div>
  );
}

export { ProjectPage };
export type { ProjectPageProps };
