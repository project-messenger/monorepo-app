import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { delay, http, HttpResponse } from "msw";

import { createMswLoader } from "../../../../.storybook/msw-loader";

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
  return (
    <GithubConnectionEditor
      {...props}
      accountCard={
        <GithubAccountCard
          workspaceId={props.workspaceId}
          projectId={props.projectId}
          viewer={{ githubLogin: "octocat" }}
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
      githubInternalErrorHandler(githubStoryApi.channels),
      githubInternalErrorHandler(githubStoryApi.statuses),
    ),
  ],
};

export const EmptyChannels: Story = {
  loaders: [
    createMswLoader(githubChannelsHandler([]), githubStatusesHandler()),
  ],
};
