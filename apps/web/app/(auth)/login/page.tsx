import { LoginPage, metadata } from "@/_pages/login";

export { metadata };

// Страница читает searchParams (?returnTo=), поэтому сегмент не может быть мгновенным.
export const instant = false;

export default async function LoginRoute({
  searchParams,
}: PageProps<"/login">) {
  const params = await searchParams;
  // Тип searchParams — string | string[] | undefined, в форме нужен только одиночный.
  const returnTo =
    typeof params?.returnTo === "string" ? params.returnTo : undefined;

  return <LoginPage returnTo={returnTo} />;
}
