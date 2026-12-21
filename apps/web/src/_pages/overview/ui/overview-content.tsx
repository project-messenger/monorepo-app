"use client";

import { SidebarMobile, WorkspaceSidebar } from "@/widgets/workspace-sidebar";
import { Button } from "@/shared/ui/button";
import { Container } from "@/shared/ui/container";
import { Typography } from "@/shared/ui/typography";

import { getOverviewSubtitle } from "../lib/get-overview-subtitle";
import { useOverview } from "../model/use-overview";

import { CreateSpaceSteps } from "./create-space-steps";
import { SpaceInvitations } from "./space-invitations";

function OverviewContent() {
  const { session, workspaces, unauthorized, ...invitationState } =
    useOverview();
  if (session.isPending)
    return (
      <Typography role="status" className="p-8">
        Загрузка…
      </Typography>
    );
  if (session.isError)
    return (
      <Container className="p-8 sm:px-8 lg:px-8">
        <Typography role="alert">Не удалось проверить сессию.</Typography>
        <Button onClick={() => void session.refetch()}>Повторить</Button>
      </Container>
    );
  if (!session.data || unauthorized)
    return (
      <Typography role="status" className="p-8">
        Переход на страницу входа…
      </Typography>
    );

  const { invitations } = invitationState;
  const hasInvitations = !!invitations.data?.length;
  const hasWorkspaces = !!workspaces.data?.length;
  const showEmptyState =
    invitations.isSuccess && !hasInvitations && workspaces.isSuccess;

  return (
    <div className="flex min-h-dvh min-w-0 flex-col bg-background text-foreground lg:flex-row">
      <WorkspaceSidebar mode="overview" />
      <SidebarMobile mode="overview" />
      <main className="min-w-0 flex-1 py-8 lg:py-16">
        <Container className="sm:px-8 lg:px-8">
          <Typography as="h1" variant="heading-page">
            Соберите команду в одном месте
          </Typography>
          <Typography
            className="mt-4 text-muted-foreground"
            variant="body-landing"
          >
            {getOverviewSubtitle(hasInvitations, hasWorkspaces)}
          </Typography>
          <CreateSpaceSteps />
          <div className="mt-[4.375rem]">
            <SpaceInvitations {...invitationState} />
            {showEmptyState && hasWorkspaces && (
              <Typography className="text-muted-foreground">
                Список команд — в меню „Пространства“: выберите пространство,
                чтобы перейти в него.
              </Typography>
            )}
            {showEmptyState && !hasWorkspaces && (
              <Typography className="text-muted-foreground">
                Пока нет пространств. Приглашения команды появятся здесь.
              </Typography>
            )}
          </div>
        </Container>
      </main>
    </div>
  );
}

export { OverviewContent };
