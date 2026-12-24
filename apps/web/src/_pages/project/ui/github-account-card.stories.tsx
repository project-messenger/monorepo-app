import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { GithubAccountCard } from "./github-account-card";
import { githubStoryIds } from "./github-story-fixtures";

const meta = {
  title: "Pages/Project/GitHub/Account Card",
  component: GithubAccountCard,
  args: {
    workspaceId: githubStoryIds.workspaceId,
    projectId: githubStoryIds.projectId,
    viewer: { githubLogin: "octocat" },
    canLink: true,
  },
  argTypes: {
    result: {
      control: "select",
      options: [undefined, "connected", "access_denied", "oauth_failed"],
    },
  },
  decorators: [
    (Story) => (
      <div className="mx-auto w-full max-w-md p-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof GithubAccountCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Connected: Story = {};
export const LinkRequired: Story = {
  args: { viewer: { githubLogin: null } },
};
export const AccountUnavailable: Story = {
  args: { viewer: { githubLogin: null }, canLink: false },
};
export const OAuthSucceeded: Story = {
  args: { result: "connected" },
};
export const OAuthFailed: Story = {
  args: { viewer: { githubLogin: null }, result: "oauth_failed" },
};
export const OAuthSucceededWithoutLink: Story = {
  args: { viewer: { githubLogin: null }, result: "connected" },
};
