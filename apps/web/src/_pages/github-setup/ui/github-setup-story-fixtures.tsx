import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse, type RequestHandler } from "msw";
import { useState, type PropsWithChildren } from "react";

import { AuthProvider } from "@/features/auth";
import {
  sessionQueryKey,
  type Project,
  type User,
  type Workspace,
} from "@/shared/api";
import { API_URL } from "@/shared/config";

const workspaceId = "6f1c1c3e-0000-4000-8000-000000000011";
const projectId = "6f1c1c3e-0000-4000-8000-000000000012";

export const githubSetupStoryIds = {
  workspaceId,
  installationId: "555666777",
} as const;

export const githubSetupStoryApi = {
  workspaces: `${API_URL}/api/workspaces`,
  projects: `${API_URL}/api/workspaces/${workspaceId}/projects`,
} as const;

const storyUser: User = {
  id: "6f1c1c3e-0000-4000-8000-000000000010",
  email: "anna@orbital.team",
  name: "Анна Смирнова",
};

export const githubSetupStoryWorkspaces: Workspace[] = [
  { id: workspaceId, name: "Orbital", role: "owner" },
];

export const githubSetupStoryProjects: Project[] = [
  {
    id: projectId,
    key: "GIT",
    name: "Веб-платформа",
    description: "",
    role: "project_admin",
  },
  {
    id: "6f1c1c3e-0000-4000-8000-000000000013",
    key: "DEV",
    name: "Только разработчик",
    description: "",
    role: "developer",
  },
];

export function githubSetupWorkspacesHandler(
  workspaces: Workspace[] = githubSetupStoryWorkspaces,
): RequestHandler {
  return http.get(githubSetupStoryApi.workspaces, () =>
    HttpResponse.json(workspaces),
  );
}

export function githubSetupProjectsHandler(
  projects: Project[] = githubSetupStoryProjects,
): RequestHandler {
  return http.get(githubSetupStoryApi.projects, () =>
    HttpResponse.json(projects),
  );
}

export function githubSetupInternalErrorHandler(url: string) {
  return http.get(url, () =>
    HttpResponse.json(
      { statusCode: 500, message: "Internal server error" },
      { status: 500 },
    ),
  );
}

export function GithubSetupStory(
  props: PropsWithChildren<{ withAuth?: boolean }>,
) {
  const { withAuth = false, children } = props;
  const [queryClient] = useState(() => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    if (withAuth) client.setQueryData(sessionQueryKey, storyUser);
    return client;
  });

  return (
    <QueryClientProvider client={queryClient}>
      {withAuth ? <AuthProvider>{children}</AuthProvider> : children}
    </QueryClientProvider>
  );
}
