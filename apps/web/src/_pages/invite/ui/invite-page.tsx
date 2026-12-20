import type { Metadata } from "next";

import { InviteScreen } from "./invite-screen";

export const metadata: Metadata = { title: "Приглашение в пространство" };

type InvitePageProps = {
  token: string;
};

function InvitePage(props: InvitePageProps) {
  const { token } = props;

  return <InviteScreen token={token} />;
}

export { InvitePage };
