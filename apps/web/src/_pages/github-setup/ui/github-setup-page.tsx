"use client";

import { AuthGuard } from "@/features/auth";
import { Container } from "@/shared/ui/container";

import { GithubSetupContent } from "./github-setup-content";

type GithubSetupPageProps = {
  installationId?: string;
};

function GithubSetupPage(props: GithubSetupPageProps) {
  const { installationId } = props;
  return (
    <AuthGuard mode="protected" fullHeight>
      <Container className="py-6 lg:py-8">
        <GithubSetupContent installationId={installationId} />
      </Container>
    </AuthGuard>
  );
}

export { GithubSetupPage };
export type { GithubSetupPageProps };
