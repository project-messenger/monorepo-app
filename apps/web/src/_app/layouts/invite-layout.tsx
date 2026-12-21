import { AuthLayout } from "./auth-layout";

type InviteLayoutProps = LayoutProps<"/invite">;

function InviteLayout(props: InviteLayoutProps) {
  return (
    <AuthLayout params={props.params} withGuestGuard={false}>
      {props.children}
    </AuthLayout>
  );
}

export { InviteLayout };
