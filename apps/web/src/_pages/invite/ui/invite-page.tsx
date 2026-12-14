import type { Metadata } from "next";

import InviteScreen from "./invite-screen";

export const metadata: Metadata = { title: "Приглашение в пространство" };

export default function InvitePage({ token }: { token: string }) {
  return <InviteScreen token={token} />;
}

export { InvitePage };
