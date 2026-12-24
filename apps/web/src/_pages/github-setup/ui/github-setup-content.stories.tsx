import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { delay, http, HttpResponse } from "msw";

import { createMswLoader } from "../../../../.storybook/msw-loader";

import { GithubSetupContent } from "./github-setup-content";
import {
  GithubSetupStory,
  githubSetupInternalErrorHandler,
  githubSetupProjectsHandler,
  githubSetupStoryApi,
  githubSetupStoryIds,
  githubSetupStoryProjects,
  githubSetupStoryWorkspaces,
  githubSetupWorkspacesHandler,
} from "./github-setup-story-fixtures";

const readyHandlers = [
  githubSetupWorkspacesHandler(),
  githubSetupProjectsHandler(),
];

const meta = {
  title: "Pages/GitHub Setup/Content",
  component: GithubSetupContent,
  decorators: [
    (Story) => (
      <GithubSetupStory>
        <div className="mx-auto w-full max-w-3xl p-6">
          <Story />
        </div>
      </GithubSetupStory>
    ),
  ],
} satisfies Meta<typeof GithubSetupContent>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WithProjects: Story = {
  args: { installationId: githubSetupStoryIds.installationId },
  loaders: [createMswLoader(...readyHandlers)],
};

export const MissingInstallation: Story = {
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

export const NoAdminProjects: Story = {
  args: { installationId: githubSetupStoryIds.installationId },
  loaders: [
    createMswLoader(
      githubSetupWorkspacesHandler(),
      githubSetupProjectsHandler(
        githubSetupStoryProjects.filter(
          (project) => project.role !== "project_admin",
        ),
      ),
    ),
  ],
};
