import { InvitePage } from "./invite-page";

type InviteRouteProps = {
  params: Promise<{ token: string }>;
};

// Адаптер маршрута: читает params сегмента и передаёт token на страницу.
async function InviteRoute(props: InviteRouteProps) {
  const { token } = await props.params;

  return <InvitePage token={token} />;
}

export { InviteRoute };
export type { InviteRouteProps };
