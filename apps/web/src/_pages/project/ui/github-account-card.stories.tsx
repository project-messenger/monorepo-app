import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { createMswLoader } from "../../../../.storybook/msw-loader";

import { useGithubControllerFindSettings } from "@/shared/api";
import {
  GithubAccountCard,
  type GithubAccountCardProps,
} from "./github-account-card";
import {
  GithubProjectStory,
  createGithubStoryApiHandlers,
  githubStoryIds,
  githubStorySettings,
} from "./github-story-fixtures";

type GithubViewer = GithubAccountCardProps["viewer"];

function GithubAccountCardPreview(props: GithubAccountCardProps) {
  const { workspaceId, projectId, viewer: initialViewer } = props;
  const settings = useGithubControllerFindSettings(workspaceId, projectId);
  const viewer = settings.data?.viewer ?? initialViewer;

  return <GithubAccountCard {...props} viewer={viewer} />;
}

const connectedViewer: GithubViewer = {
  githubLogin: "octocat",
  githubLinked: true,
  hasPassword: true,
};

const linkedWithoutAccessViewer: GithubViewer = {
  githubLogin: null,
  githubLinked: true,
  hasPassword: true,
};

const noAccountViewer: GithubViewer = {
  githubLogin: null,
  githubLinked: false,
  hasPassword: true,
};

function accountHandlers(viewer: GithubViewer) {
  return createGithubStoryApiHandlers({
    ...githubStorySettings,
    connection: null,
    viewer,
  });
}

function accountLoader(viewer: GithubViewer) {
  return createMswLoader(() => accountHandlers(viewer));
}

const meta = {
  title: "Pages/Project/GitHub/Account Card",
  component: GithubAccountCardPreview,
  args: {
    workspaceId: githubStoryIds.workspaceId,
    projectId: githubStoryIds.projectId,
    viewer: connectedViewer,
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
} satisfies Meta<typeof GithubAccountCardPreview>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Connected: Story = {
  loaders: [accountLoader(connectedViewer)],
};
export const ConnectedWithoutPassword: Story = {
  args: {
    viewer: { githubLogin: "octocat", githubLinked: true, hasPassword: false },
  },
  loaders: [
    accountLoader({
      githubLogin: "octocat",
      githubLinked: true,
      hasPassword: false,
    }),
  ],
};
export const LinkedWithoutAccess: Story = {
  args: { viewer: linkedWithoutAccessViewer },
  loaders: [accountLoader(linkedWithoutAccessViewer)],
};
export const LinkRequired: Story = {
  args: { viewer: noAccountViewer },
  loaders: [accountLoader(noAccountViewer)],
};
export const AccountUnavailable: Story = {
  args: { viewer: noAccountViewer, canLink: false },
  loaders: [accountLoader(noAccountViewer)],
};
export const OAuthSucceeded: Story = {
  args: { result: "connected" },
  loaders: [accountLoader(connectedViewer)],
};
export const OAuthFailed: Story = {
  args: {
    viewer: noAccountViewer,
    result: "oauth_failed",
  },
  loaders: [accountLoader(noAccountViewer)],
};
export const OAuthSucceededWithoutLink: Story = {
  args: {
    viewer: noAccountViewer,
    result: "connected",
  },
  loaders: [accountLoader(noAccountViewer)],
};
export const AccountLinkedElsewhere: Story = {
  args: {
    viewer: noAccountViewer,
    result: "account_linked_elsewhere",
  },
  loaders: [accountLoader(noAccountViewer)],
};
export const AnotherAccountLinked: Story = {
  args: {
    viewer: noAccountViewer,
    result: "another_account_linked",
  },
  loaders: [accountLoader(noAccountViewer)],
};
