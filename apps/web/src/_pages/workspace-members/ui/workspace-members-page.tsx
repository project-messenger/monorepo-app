import type { Metadata } from "next";

import { Container } from "@/shared/ui/container";
import { Typography } from "@/shared/ui/typography";

import { MembersAccess } from "./members-access";

// Заголовок один для вкладки браузера и заголовка страницы
const PAGE_TITLE = "Команда и доступ";

export const metadata: Metadata = { title: PAGE_TITLE };

type WorkspaceMembersPageProps = {
  workspaceId: string;
};

function WorkspaceMembersPage(props: WorkspaceMembersPageProps) {
  const { workspaceId } = props;

  return (
    <div className="flex flex-col">
      <div className="border-b border-border-subtle bg-card">
        <Container className="py-6 lg:py-8">
          <Typography as="h1">{PAGE_TITLE}</Typography>
        </Container>
      </div>

      <Container className="flex flex-col gap-6 py-6 lg:py-8">
        <div className="flex flex-col gap-1">
          <Typography as="h2">Команда делает пространство живым</Typography>
          <Typography as="p" className="text-muted-foreground">
            Пригласите коллег и настройте, кто чем управляет.
          </Typography>
        </div>

        <MembersAccess workspaceId={workspaceId} />
      </Container>
    </div>
  );
}

export { WorkspaceMembersPage };
export type { WorkspaceMembersPageProps };
