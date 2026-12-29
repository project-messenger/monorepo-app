import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse, type RequestHandler } from "msw";
import { useState, type PropsWithChildren } from "react";

import type {
  Channel,
  CreateGithubConnectionRequest,
  GithubConnection,
  GithubInstallation,
  GithubRepository,
  GithubSettings,
  TaskStatus,
  UpdateGithubConnectionRequest,
} from "@/shared/api";
import { API_URL } from "@/shared/config";

const workspaceId = "6f1c1c3e-0000-4000-8000-000000000001";
const projectId = "6f1c1c3e-0000-4000-8000-000000000002";
const channelDiscussionsId = "6f1c1c3e-0000-4000-8000-000000000003";
const channelReleasesId = "6f1c1c3e-0000-4000-8000-000000000004";
const statusReviewId = "6f1c1c3e-0000-4000-8000-000000000005";
const statusDoneId = "6f1c1c3e-0000-4000-8000-000000000006";

const baseUrl = `${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}`;

export const githubStoryIds = {
  workspaceId,
  projectId,
  channelDiscussionsId,
  channelReleasesId,
  statusReviewId,
  statusDoneId,
  installationId: "123456789",
  secondInstallationId: "111222333",
} as const;

export const githubStoryApi = {
  settings: `${baseUrl}/github`,
  connection: `${baseUrl}/github/connection`,
  installations: `${baseUrl}/github/installations`,
  repositories: (installationId: string) =>
    `${baseUrl}/github/installations/${installationId}/repositories`,
  channels: `${baseUrl}/channels`,
  statuses: `${baseUrl}/tasks/statuses`,
} as const;

export const githubStoryRepository: GithubRepository = {
  id: "987654321",
  fullName: "octo/messenger",
  isPrivate: true,
  defaultBranch: "main",
  htmlUrl: "https://github.com/octo/messenger",
};

export const githubStoryRepositories: GithubRepository[] = [
  githubStoryRepository,
  {
    id: "123123123",
    fullName: "octo/public-site",
    isPrivate: false,
    defaultBranch: "main",
    htmlUrl: "https://github.com/octo/public-site",
  },
];

export const githubStoryInstallations: GithubInstallation[] = [
  {
    id: githubStoryIds.installationId,
    accountLogin: "octocat",
    accountType: "User",
  },
  {
    id: githubStoryIds.secondInstallationId,
    accountLogin: "octo-org",
    accountType: "Organization",
  },
];

export const githubStoryChannels: Channel[] = [
  {
    id: channelDiscussionsId,
    workspaceId,
    projectId,
    name: "Обсуждения",
    isPrivate: false,
    isMember: true,
    lastChangeSeq: "0",
    lastReadSeq: "0",
    unreadCount: 0,
    mentionCount: 0,
    firstUnreadSeq: null,
    lastMessageAt: null,
    createdAt: "2026-12-22T10:00:00Z",
  },
  {
    id: channelReleasesId,
    workspaceId,
    projectId,
    name: "Релизы",
    isPrivate: false,
    isMember: true,
    lastChangeSeq: "0",
    lastReadSeq: "0",
    unreadCount: 0,
    mentionCount: 0,
    firstUnreadSeq: null,
    lastMessageAt: null,
    createdAt: "2026-12-22T10:00:00Z",
  },
];

export const githubStoryStatuses: TaskStatus[] = [
  { id: statusReviewId, name: "На проверке" },
  { id: statusDoneId, name: "Готово" },
];

export const githubStoryConnection: GithubConnection = {
  id: "6f1c1c3e-0000-4000-8000-000000000007",
  version: 1,
  repository: githubStoryRepository,
  channelId: channelDiscussionsId,
  autoTransitions: {
    openedStatusId: statusReviewId,
    reopenedStatusId: statusReviewId,
    mergedStatusId: statusDoneId,
    closedStatusId: null,
  },
  createdAt: "2026-12-22T10:00:00Z",
  updatedAt: "2026-12-22T10:00:00Z",
};

export const githubStorySettings: GithubSettings = {
  configured: true,
  installUrl: "https://github.com/apps/messenger-test/installations/new",
  viewer: { githubLogin: "octocat", githubLinked: true, hasPassword: true },
  connection: githubStoryConnection,
};

export function githubSettingsHandler(
  settings: GithubSettings = githubStorySettings,
): RequestHandler {
  return http.get(githubStoryApi.settings, () => HttpResponse.json(settings));
}

function createStoryConnection(
  request: CreateGithubConnectionRequest,
  id: string,
  updatedAt: string,
): GithubConnection {
  const repository =
    githubStoryRepositories.find((item) => item.id === request.repositoryId) ??
    githubStoryRepository;
  return {
    id,
    version: 1,
    repository,
    channelId: request.channelId,
    autoTransitions: {
      openedStatusId: request.autoTransitions?.openedStatusId ?? null,
      reopenedStatusId: request.autoTransitions?.reopenedStatusId ?? null,
      mergedStatusId: request.autoTransitions?.mergedStatusId ?? null,
      closedStatusId: request.autoTransitions?.closedStatusId ?? null,
    },
    createdAt: githubStoryConnection.createdAt,
    updatedAt,
  };
}

function statusAfterUpdate(
  current: string | null,
  next: string | null | undefined,
) {
  return next === undefined ? current : (next ?? null);
}

function updateStoryConnection(
  current: GithubConnection,
  request: UpdateGithubConnectionRequest,
  updatedAt: string,
): GithubConnection {
  return {
    ...current,
    version: current.version + 1,
    channelId: request.channelId ?? current.channelId,
    autoTransitions: {
      openedStatusId: statusAfterUpdate(
        current.autoTransitions.openedStatusId,
        request.autoTransitions?.openedStatusId,
      ),
      reopenedStatusId: statusAfterUpdate(
        current.autoTransitions.reopenedStatusId,
        request.autoTransitions?.reopenedStatusId,
      ),
      mergedStatusId: statusAfterUpdate(
        current.autoTransitions.mergedStatusId,
        request.autoTransitions?.mergedStatusId,
      ),
      closedStatusId: statusAfterUpdate(
        current.autoTransitions.closedStatusId,
        request.autoTransitions?.closedStatusId,
      ),
    },
    updatedAt,
  };
}

function githubStoryConflictResponse() {
  return HttpResponse.json(
    {
      statusCode: 409,
      message: "The GitHub connection has changed; reload settings and retry",
      errorCode: "github_connection_conflict",
    },
    { status: 409 },
  );
}

export function createGithubStoryApiHandlers(
  initialSettings: GithubSettings = githubStorySettings,
): RequestHandler[] {
  let currentSettings = initialSettings;
  return [
    http.get(githubStoryApi.settings, () => HttpResponse.json(currentSettings)),
    http.post(githubStoryApi.connection, async ({ request }) => {
      const body = (await request.json()) as CreateGithubConnectionRequest;
      const connection = createStoryConnection(
        body,
        crypto.randomUUID(),
        new Date().toISOString(),
      );
      currentSettings = { ...currentSettings, connection };
      return HttpResponse.json(connection, { status: 201 });
    }),
    http.patch(githubStoryApi.connection, async ({ request }) => {
      const current = currentSettings.connection;
      if (!current) {
        return HttpResponse.json(
          {
            statusCode: 404,
            message: "GitHub connection not found",
            errorCode: "github_not_connected",
          },
          { status: 404 },
        );
      }
      const body = (await request.json()) as UpdateGithubConnectionRequest;
      if (
        body.expectedConnectionId !== current.id ||
        body.expectedVersion !== current.version
      ) {
        return githubStoryConflictResponse();
      }
      const connection = updateStoryConnection(
        current,
        body,
        new Date().toISOString(),
      );
      currentSettings = { ...currentSettings, connection };
      return HttpResponse.json(connection);
    }),
    http.delete(githubStoryApi.connection, ({ request }) => {
      const current = currentSettings.connection;
      if (!current) {
        return HttpResponse.json(
          {
            statusCode: 404,
            message: "GitHub connection not found",
            errorCode: "github_not_connected",
          },
          { status: 404 },
        );
      }
      const params = new URL(request.url).searchParams;
      if (
        params.get("expectedConnectionId") !== current.id ||
        params.get("expectedVersion") !== String(current.version)
      ) {
        return githubStoryConflictResponse();
      }
      currentSettings = { ...currentSettings, connection: null };
      return new HttpResponse(null, { status: 204 });
    }),
    http.delete(`${API_URL}/api/auth/github/link`, () => {
      currentSettings = {
        ...currentSettings,
        viewer: {
          ...currentSettings.viewer,
          githubLogin: null,
          githubLinked: false,
        },
      };
      return new HttpResponse(null, { status: 204 });
    }),
  ];
}

export function githubInstallationsHandler(
  installations: GithubInstallation[] = githubStoryInstallations,
): RequestHandler {
  return http.get(githubStoryApi.installations, () =>
    HttpResponse.json(installations),
  );
}

export function githubRepositoriesHandler(
  repositories: GithubRepository[] = githubStoryRepositories,
): RequestHandler {
  return http.get(
    `${baseUrl}/github/installations/:installationId/repositories`,
    () => HttpResponse.json(repositories),
  );
}

export function githubChannelsHandler(
  channels: Channel[] = githubStoryChannels,
): RequestHandler {
  return http.get(githubStoryApi.channels, () => HttpResponse.json(channels));
}

export function githubStatusesHandler(
  statuses: TaskStatus[] = githubStoryStatuses,
): RequestHandler {
  return http.get(githubStoryApi.statuses, () => HttpResponse.json(statuses));
}

export function githubInternalErrorHandler(url: string) {
  return http.get(url, () =>
    HttpResponse.json(
      { statusCode: 500, message: "Internal server error" },
      { status: 500 },
    ),
  );
}

export function githubAuthorizationRequiredHandler(url: string) {
  return http.get(url, () =>
    HttpResponse.json(
      {
        statusCode: 403,
        message: "Connect a GitHub account to continue",
        errorCode: "github_authorization_required",
      },
      { status: 403 },
    ),
  );
}

export function GithubProjectStory(props: PropsWithChildren) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      {props.children}
    </QueryClientProvider>
  );
}
