import { InvitePage, metadata } from "@/_pages/invite";

export { metadata };

export default async function InviteTokenPage({
  params,
}: PageProps<"/invite/[token]">) {
  const { token } = await params;

  return <InvitePage token={token} />;
}
