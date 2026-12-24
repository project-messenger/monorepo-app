"use client";

import type { ReactNode } from "react";

import { GitBranch } from "lucide-react";

import type { GithubViewer } from "@/shared/api";
import { Alert, AlertTitle } from "@/shared/ui/alert";
import { buttonVariants } from "@/shared/ui/button";
import { Card, CardContent, CardHeader } from "@/shared/ui/card";
import { Typography } from "@/shared/ui/typography";

import {
  buildGithubAccountLinkUrl,
  GITHUB_SETTINGS_TEXTS,
  githubAccountResultForViewer,
  githubAccountReturnToPath,
} from "../model/github-settings";

type GithubAccountCardProps = {
  workspaceId: string;
  projectId: string;
  viewer: GithubViewer;
  canLink: boolean;
  initialInstallationId?: string;
  result?: string;
};

function GithubAccountCard(props: GithubAccountCardProps) {
  const {
    workspaceId,
    projectId,
    viewer,
    canLink,
    initialInstallationId,
    result,
  } = props;
  const resultAlert = githubAccountResultForViewer(result, viewer);
  const linkHref = buildGithubAccountLinkUrl(
    githubAccountReturnToPath(workspaceId, projectId, initialInstallationId),
  );

  let content: ReactNode;
  if (viewer.githubLogin) {
    content = (
      <div className="flex items-center gap-2">
        <GitBranch aria-hidden className="size-4 text-muted-foreground" />
        <Typography as="p" variant="body">
          {GITHUB_SETTINGS_TEXTS.accountConnected(viewer.githubLogin)}
        </Typography>
      </div>
    );
  } else if (canLink) {
    content = (
      <div className="flex flex-col gap-3">
        <Typography as="p" variant="body" className="text-muted-foreground">
          {GITHUB_SETTINGS_TEXTS.accountMissing}
        </Typography>
        <a href={linkHref} className={buttonVariants({ className: "w-fit" })}>
          <GitBranch aria-hidden className="size-4" />
          {GITHUB_SETTINGS_TEXTS.accountLinkLabel}
        </a>
      </div>
    );
  } else {
    content = (
      <Typography as="p" variant="body" className="text-muted-foreground">
        {GITHUB_SETTINGS_TEXTS.accountUnavailable}
      </Typography>
    );
  }

  return (
    <Card>
      <CardHeader>
        <Typography as="h2" variant="heading-subsection">
          {GITHUB_SETTINGS_TEXTS.accountTitle}
        </Typography>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {resultAlert && (
          <Alert variant={resultAlert.variant}>
            <AlertTitle>{resultAlert.text}</AlertTitle>
          </Alert>
        )}
        {content}
      </CardContent>
    </Card>
  );
}

export { GithubAccountCard };
export type { GithubAccountCardProps };
