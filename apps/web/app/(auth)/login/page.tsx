import { LoginPage, metadata } from "@/_pages/login";

export { metadata };

// Guest AuthGuard читает ?returnTo= через useSearchParams, поэтому сегмент не
// может быть мгновенным; серверному компоненту передавать параметры не нужно.
export const instant = false;

export default function LoginRoute() {
  return <LoginPage />;
}
