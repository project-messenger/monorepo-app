import { normalizeGithubInstallationId } from "@/shared/api";

import { GithubSetupPage } from "./github-setup-page";

type GithubSetupRouteProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

async function GithubSetupRoute(props: GithubSetupRouteProps) {
  const query = await props.searchParams;
  const installationId =
    firstValue(query.installation_id) ?? firstValue(query.installationId);

  return (
    <GithubSetupPage
      installationId={normalizeGithubInstallationId(installationId)}
    />
  );
}

export { GithubSetupRoute };
export type { GithubSetupRouteProps };
