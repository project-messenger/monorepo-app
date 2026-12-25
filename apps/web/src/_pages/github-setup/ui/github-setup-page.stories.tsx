import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { delay, http, HttpResponse } from "msw";

import { createMswLoader } from "../../../../.storybook/msw-loader";

import { GithubSetupPage } from "./github-setup-page";
import {
  GithubSetupStory,
  githubSetupInternalErrorHandler,
  githubSetupProjectsHandler,
  githubSetupStoryApi,
  githubSetupStoryIds,
  githubSetupStoryWorkspaces,
  githubSetupWorkspacesHandler,
} from "./github-setup-story-fixtures";

const readyHandlers = [
  githubSetupWorkspacesHandler(),
  githubSetupProjectsHandler(),
];

const meta = {
  title: "Pages/GitHub Setup/Page",
  component: GithubSetupPage,
  parameters: {
    layout: "fullscreen",
    nextjs: { navigation: { pathname: "/github/setup" } },
  },
  decorators: [
    (Story) => (
      <GithubSetupStory withAuth>
        <Story />
      </GithubSetupStory>
    ),
  ],
} satisfies Meta<typeof GithubSetupPage>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { installationId: githubSetupStoryIds.installationId },
  loaders: [createMswLoader(...readyHandlers)],
};

export const Loading: Story = {
  args: { installationId: githubSetupStoryIds.installationId },
  loaders: [
    createMswLoader(
      http.get(githubSetupStoryApi.workspaces, async () => {
        await delay("infinite");
        return HttpResponse.json(githubSetupStoryWorkspaces);
      }),
    ),
  ],
};

export const Error: Story = {
  args: { installationId: githubSetupStoryIds.installationId },
  loaders: [
    createMswLoader(
      githubSetupInternalErrorHandler(githubSetupStoryApi.workspaces),
    ),
  ],
};

export const EmptyWorkspaces: Story = {
  args: { installationId: githubSetupStoryIds.installationId },
  loaders: [createMswLoader(githubSetupWorkspacesHandler([]))],
};
