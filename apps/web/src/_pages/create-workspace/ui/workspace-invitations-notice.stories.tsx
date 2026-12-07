import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Decorator, Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState, type PropsWithChildren } from "react";

import {
  getInvitationsControllerFindMineQueryKey,
  type IncomingInvitation,
} from "@/shared/api";
import { WorkspaceInvitationsNotice } from "./workspace-invitations-notice";

const invitations: IncomingInvitation[] = [
  {
    id: "301c47e1-9ae8-4dc7-b833-48bcd8d7f63b",
    workspace: {
      id: "83b48883-c76f-4378-b753-4bcde55be25d",
      name: "Orbital",
    },
    role: "member",
    createdAt: "2026-11-18T10:30:00.000Z",
  },
  {
    id: "1b1486bb-9bc5-47fa-8a3c-f84ff65bf784",
    workspace: {
      id: "b55a10b1-a59b-4b3b-8fe1-fbcb3f32d665",
      name: "Studio",
    },
    role: "admin",
    createdAt: "2026-11-17T15:15:00.000Z",
  },
];

function WithQueryClient({ children }: PropsWithChildren) {
  const [queryClient] = useState(() => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: Infinity },
      },
    });
    client.setQueryData(
      getInvitationsControllerFindMineQueryKey(),
      invitations,
    );

    return client;
  });

  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

const withQueryClient: Decorator = (Story) => (
  <WithQueryClient>
    <Story />
  </WithQueryClient>
);

const meta = {
  title: "Features/Create Workspace/Invitations Notice",
  component: WorkspaceInvitationsNotice,
  args: {
    onAcceptInvitation: (invitation) =>
      console.info("Storybook: accept invitation", invitation.id),
    onDeclineInvitation: (invitation) =>
      console.info("Storybook: decline invitation", invitation.id),
  },
  decorators: [withQueryClient],
  render: (args) => (
    <div className="mx-auto w-full max-w-[35rem] p-8">
      <WorkspaceInvitationsNotice {...args} />
    </div>
  ),
} satisfies Meta<typeof WorkspaceInvitationsNotice>;

export default meta;
type Story = StoryObj<typeof meta>;

export const TwoInvitations: Story = {};
