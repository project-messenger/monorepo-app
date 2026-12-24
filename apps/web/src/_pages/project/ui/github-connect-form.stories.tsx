import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { delay, http, HttpResponse } from "msw";

import { createMswLoader } from "../../../../.storybook/msw-loader";

import { GithubConnectForm } from "./github-connect-form";
import {
  GithubProjectStory,
  createGithubStoryApiHandlers,
  githubAuthorizationRequiredHandler,
  githubChannelsHandler,
  githubInstallationsHandler,
  githubInternalErrorHandler,
  githubRepositoriesHandler,
  githubStoryApi,
  githubStoryIds,
} from "./github-story-fixtures";

const readyHandlers = [
  ...createGithubStoryApiHandlers(),
  githubInstallationsHandler(),
  githubRepositoriesHandler(),
  githubChannelsHandler(),
];

const meta = {
  title: "Pages/Project/GitHub/Connect Form",
  component: GithubConnectForm,
  args: {
    workspaceId: githubStoryIds.workspaceId,
    projectId: githubStoryIds.projectId,
    installUrl: "https://github.com/apps/messenger-test/installations/new",
    hasGithubAccount: true,
  },
  decorators: [
    (Story) => (
      <GithubProjectStory>
        <div className="mx-auto w-full max-w-3xl p-6">
          <Story />
        </div>
      </GithubProjectStory>
    ),
  ],
} satisfies Meta<typeof GithubConnectForm>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  loaders: [createMswLoader(...readyHandlers)],
};

export const InstallationPreselected: Story = {
  args: { initialInstallationId: githubStoryIds.secondInstallationId },
  loaders: [createMswLoader(...readyHandlers)],
};

export const Loading: Story = {
  loaders: [
    createMswLoader(
      githubChannelsHandler(),
      http.get(githubStoryApi.installations, async () => {
        await delay("infinite");
        return HttpResponse.json([]);
      }),
    ),
  ],
};

export const Error: Story = {
  loaders: [
    createMswLoader(
      githubChannelsHandler(),
      githubInternalErrorHandler(githubStoryApi.installations),
    ),
  ],
};

export const AuthorizationRequired: Story = {
  loaders: [
    createMswLoader(
      githubChannelsHandler(),
      githubAuthorizationRequiredHandler(githubStoryApi.installations),
    ),
  ],
};

export const EmptyInstallations: Story = {
  loaders: [
    createMswLoader(githubInstallationsHandler([]), githubChannelsHandler()),
  ],
};

export const AccountRequired: Story = {
  args: { hasGithubAccount: false },
};
