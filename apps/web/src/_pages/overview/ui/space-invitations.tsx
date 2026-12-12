import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { Typography } from "@/shared/ui/typography";

import type { useOverviewInvitations } from "../model/use-overview-invitations";

type SpaceInvitationsProps = ReturnType<typeof useOverviewInvitations>;

function SpaceInvitations(props: SpaceInvitationsProps) {
  const { invitations, accept, decline, notice, respond } = props;
  const pending = accept.isPending || decline.isPending;

  return (
    <section aria-label="Приглашения">
      {notice && (
        <Typography role="status" className="mb-4 text-primary">
          {notice}
        </Typography>
      )}
      {invitations.isError && (
        <div>
          <Typography role="alert">
            Не удалось загрузить приглашения.
          </Typography>
          <Button
            className="mt-3"
            aria-label="Повторить загрузку приглашений"
            onClick={() => void invitations.refetch()}
          >
            Повторить
          </Button>
        </div>
      )}
      {!invitations.isError && invitations.isPending && (
        <Typography role="status">Загрузка приглашений…</Typography>
      )}
      {invitations.isSuccess && !!invitations.data.length && (
        <>
          <Typography as="h2" variant="heading-section">
            Входящие приглашения ({invitations.data.length})
          </Typography>
          <Typography className="mt-2 text-muted-foreground">
            Примите приглашение, чтобы присоединиться к команде, или отклоните
            его.
          </Typography>
          <ul className="mt-8 space-y-4">
            {invitations.data.map((invitation) => (
              <li key={invitation.id}>
                <Card className="flex-col gap-4 rounded-[0.625rem] border-0 bg-surface px-6 py-5 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    <Typography
                      as="h3"
                      variant="heading-subsection"
                      className="wrap-anywhere"
                    >
                      {invitation.workspace.name}
                    </Typography>
                    <Typography className="mt-3 text-muted-foreground">
                      Приглашение в пространство команды
                    </Typography>
                  </div>
                  <div className="flex flex-wrap gap-4 lg:gap-10">
                    <Button
                      className="w-full sm:w-[9.375rem]"
                      variant="secondary"
                      size="app"
                      disabled={pending}
                      aria-label={`Отклонить приглашение в ${invitation.workspace.name}`}
                      onClick={() => respond(invitation.id, "decline")}
                    >
                      Отклонить
                    </Button>
                    <Button
                      className="w-full sm:w-[9.375rem]"
                      size="app"
                      disabled={pending}
                      aria-label={`Принять приглашение в ${invitation.workspace.name}`}
                      onClick={() => respond(invitation.id, "accept")}
                    >
                      Принять
                    </Button>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export { SpaceInvitations };
