import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { GithubAccountCard } from "./github-account-card";
import { GithubProjectStory, githubStoryIds } from "./github-story-fixtures";

const meta = {
  title: "Pages/Project/GitHub/Account Card",
  component: GithubAccountCard,
  args: {
    workspaceId: githubStoryIds.workspaceId,
    projectId: githubStoryIds.projectId,
    viewer: { githubLogin: "octocat", hasPassword: true },
    canLink: true,
  },
  argTypes: {
    result: {
      control: "select",
      options: [
        undefined,
        "connected",
        "access_denied",
        "oauth_failed",
        "account_linked_elsewhere",
        "another_account_linked",
      ],
    },
  },
  decorators: [
    (Story) => (
      <GithubProjectStory>
        <div className="mx-auto w-full max-w-md p-6">
          <Story />
        </div>
      </GithubProjectStory>
    ),
  ],
} satisfies Meta<typeof GithubAccountCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Connected: Story = {};
export const ConnectedWithoutPassword: Story = {
  args: { viewer: { githubLogin: "octocat", hasPassword: false } },
};
export const LinkRequired: Story = {
  args: { viewer: { githubLogin: null, hasPassword: true } },
};
export const AccountUnavailable: Story = {
  args: { viewer: { githubLogin: null, hasPassword: true }, canLink: false },
};
export const OAuthSucceeded: Story = {
  args: { result: "connected" },
};
export const OAuthFailed: Story = {
  args: {
    viewer: { githubLogin: null, hasPassword: true },
    result: "oauth_failed",
  },
};
export const OAuthSucceededWithoutLink: Story = {
  args: {
    viewer: { githubLogin: null, hasPassword: true },
    result: "connected",
  },
};
export const AccountLinkedElsewhere: Story = {
  args: {
    viewer: { githubLogin: null, hasPassword: true },
    result: "account_linked_elsewhere",
  },
};
export const AnotherAccountLinked: Story = {
  args: {
    viewer: { githubLogin: null, hasPassword: true },
    result: "another_account_linked",
  },
};
