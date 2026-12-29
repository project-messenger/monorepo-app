import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { delay, http, HttpResponse } from "msw";

import { createMswLoader } from "../../../../.storybook/msw-loader";

import { useGithubControllerFindSettings } from "@/shared/api";
import { GithubAccountCard } from "./github-account-card";
import {
  GithubConnectionEditor,
  type GithubConnectionEditorProps,
} from "./github-connection-editor";
import {
  GithubProjectStory,
  createGithubStoryApiHandlers,
  githubChannelsHandler,
  githubInternalErrorHandler,
  githubStatusesHandler,
  githubStoryApi,
  githubStoryConnection,
  githubStoryIds,
} from "./github-story-fixtures";

const readyHandlers = [
  ...createGithubStoryApiHandlers(),
  githubChannelsHandler(),
  githubStatusesHandler(),
];

type GithubConnectionEditorPreviewProps = Omit<
  GithubConnectionEditorProps,
  "accountCard"
>;

function GithubConnectionEditorPreview(
  props: GithubConnectionEditorPreviewProps,
) {
  const { workspaceId, projectId, connection: initialConnection } = props;
  const settingsQuery = useGithubControllerFindSettings(workspaceId, projectId);
  // initialConnection показываем только до загрузки настроек: если сервер вернул
  // null после отключения, редактор должен скрыться, а не вернуть старые данные.
  const connection =
    settingsQuery.data === undefined
      ? initialConnection
      : settingsQuery.data.connection;
  if (connection === null) return null;

  return (
    <GithubConnectionEditor
      key={`${connection.id}:${connection.version}`}
      {...props}
      connection={connection}
      accountCard={
        <GithubAccountCard
          workspaceId={workspaceId}
          projectId={projectId}
          viewer={{
            githubLogin: "octocat",
            githubLinked: true,
            hasPassword: true,
          }}
          canLink
        />
      }
    />
  );
}

const meta = {
  title: "Pages/Project/GitHub/Connection Editor",
  component: GithubConnectionEditorPreview,
  args: {
    workspaceId: githubStoryIds.workspaceId,
    projectId: githubStoryIds.projectId,
    connection: githubStoryConnection,
  },
  decorators: [
    (Story) => (
      <GithubProjectStory>
        <div className="mx-auto w-full max-w-5xl p-6">
          <Story />
        </div>
      </GithubProjectStory>
    ),
  ],
} satisfies Meta<typeof GithubConnectionEditorPreview>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  loaders: [createMswLoader(...readyHandlers)],
};

export const Loading: Story = {
  loaders: [
    createMswLoader(
      ...createGithubStoryApiHandlers(),
      http.get(githubStoryApi.channels, async () => {
        await delay("infinite");
        return HttpResponse.json([]);
      }),
      http.get(githubStoryApi.statuses, async () => {
        await delay("infinite");
        return HttpResponse.json([]);
      }),
    ),
  ],
};

export const Error: Story = {
  loaders: [
    createMswLoader(
      ...createGithubStoryApiHandlers(),
      githubInternalErrorHandler(githubStoryApi.channels),
      githubInternalErrorHandler(githubStoryApi.statuses),
    ),
  ],
};

export const EmptyChannels: Story = {
  loaders: [
    createMswLoader(
      ...createGithubStoryApiHandlers(),
      githubChannelsHandler([]),
      githubStatusesHandler(),
    ),
  ],
};
