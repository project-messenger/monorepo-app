"use client";

import { useState } from "react";

import { ProjectTasksPanel } from "./project-tasks-panel";

type ProjectBoardPageProps = {
  workspaceId: string;
  projectId: string;
};

function ProjectBoardPage(props: ProjectBoardPageProps) {
  const { workspaceId, projectId } = props;
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  return (
    <ProjectTasksPanel
      workspaceId={workspaceId}
      projectId={projectId}
      selectedTaskId={selectedTaskId}
      onSelectTask={setSelectedTaskId}
    />
  );
}

export { ProjectBoardPage };
export type { ProjectBoardPageProps };
