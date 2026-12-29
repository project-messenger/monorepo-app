import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { delay, http, HttpResponse } from "msw";

import { createMswLoader } from "../../../../.storybook/msw-loader";

import {
  GithubProjectStory,
  createGithubStoryApiHandlers,
  githubChannelsHandler,
  githubInstallationsHandler,
  githubInternalErrorHandler,
  githubRepositoriesHandler,
  githubSettingsHandler,
  githubStatusesHandler,
  githubStoryApi,
  githubStoryIds,
  githubStorySettings,
} from "./github-story-fixtures";
import { GithubSettingsPanel } from "./github-settings-panel";

const connectedHandlers = [
  ...createGithubStoryApiHandlers(),
  githubInstallationsHandler(),
  githubRepositoriesHandler(),
  githubChannelsHandler(),
  githubStatusesHandler(),
];

const disconnectedHandlers = [
  ...createGithubStoryApiHandlers({
    ...githubStorySettings,
    connection: null,
  }),
  githubInstallationsHandler(),
  githubRepositoriesHandler(),
  githubChannelsHandler(),
  githubStatusesHandler(),
];

const meta = {
  title: "Pages/Project/GitHub/Settings Panel",
  component: GithubSettingsPanel,
  args: {
    workspaceId: githubStoryIds.workspaceId,
    projectId: githubStoryIds.projectId,
    canManage: true,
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
} satisfies Meta<typeof GithubSettingsPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Connected: Story = {
  loaders: [createMswLoader(...connectedHandlers)],
};

export const Disconnected: Story = {
  loaders: [createMswLoader(...disconnectedHandlers)],
};

export const Loading: Story = {
  loaders: [
    createMswLoader(
      http.get(githubStoryApi.settings, async () => {
        await delay("infinite");
        return HttpResponse.json(githubStorySettings);
      }),
    ),
  ],
};

export const Error: Story = {
  loaders: [
    createMswLoader(githubInternalErrorHandler(githubStoryApi.settings)),
  ],
};

export const NotConfigured: Story = {
  loaders: [
    createMswLoader(
      githubSettingsHandler({
        configured: false,
        installUrl: null,
        viewer: { githubLogin: null, githubLinked: false, hasPassword: true },
        connection: null,
      }),
    ),
  ],
};

export const AdminOnly: Story = {
  args: { canManage: false },
};
