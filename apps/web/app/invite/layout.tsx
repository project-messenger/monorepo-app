import { AuthLayout } from "@/_app";

// Страница приглашения читает params, поэтому сегмент не пререндерится.
export const instant = false;

export default function InviteLayout({
  children,
  params,
}: LayoutProps<"/invite">) {
  return (
    <AuthLayout params={params} withGuestGuard={false}>
      {children}
    </AuthLayout>
  );
}
