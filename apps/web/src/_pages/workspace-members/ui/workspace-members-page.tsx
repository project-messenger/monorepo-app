import type { Metadata } from "next";

import { Container } from "@/shared/ui/container";
import { Typography } from "@/shared/ui/typography";

import { MembersAccess } from "./members-access";

export const metadata: Metadata = { title: "Команда и доступ" };

export function WorkspaceMembersPage() {
  return (
    <Container className="flex flex-col gap-6 py-8 lg:py-10">
      <div className="flex flex-col gap-4">
        <Typography as="h1">Команда и доступ</Typography>
        <div className="flex flex-col gap-1">
          <Typography as="h2">Команда делает пространство живым</Typography>
          <Typography as="p" className="text-muted-foreground">
            Пригласите коллег и настройте, кто чем управляет.
          </Typography>
        </div>
      </div>

      <MembersAccess />
    </Container>
  );
}
