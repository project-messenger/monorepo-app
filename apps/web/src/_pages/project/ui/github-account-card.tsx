"use client";

import { useState, type ReactNode } from "react";

import { GitBranch } from "lucide-react";

import type { GithubViewer } from "@/shared/api";
import { Alert, AlertDescription, AlertTitle } from "@/shared/ui/alert";
import { Button, buttonVariants } from "@/shared/ui/button";
import { Card, CardContent, CardHeader } from "@/shared/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { Typography } from "@/shared/ui/typography";

import {
  buildGithubAccountLinkUrl,
  GITHUB_SETTINGS_TEXTS,
  githubAccountResultForViewer,
  githubAccountReturnToPath,
  githubSettingsUrlWithoutResult,
} from "../model/github-settings";
import { useGithubUnlinkAccount } from "../model/use-github-settings";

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
  const [isUnlinkOpen, setUnlinkOpen] = useState(false);
  const [isResultDismissed, setResultDismissed] = useState(false);
  const { unlink, isPending: isUnlinking } = useGithubUnlinkAccount();
  const resultAlert = isResultDismissed
    ? null
    : githubAccountResultForViewer(result, viewer);
  const linkHref = buildGithubAccountLinkUrl(
    githubAccountReturnToPath(workspaceId, projectId, initialInstallationId),
  );

  async function confirmUnlink() {
    const ok = await unlink();
    if (!ok) return;
    setUnlinkOpen(false);
    setResultDismissed(true);
    const { pathname, search, hash } = window.location;
    if (new URLSearchParams(search).has("github")) {
      window.history.replaceState(
        null,
        "",
        githubSettingsUrlWithoutResult(pathname, search, hash),
      );
    }
  }

  let content: ReactNode;
  if (viewer.githubLinked) {
    content = (
      <div className="flex flex-col items-start gap-3">
        {viewer.githubLogin ? (
          <div className="flex items-center gap-2">
            <GitBranch aria-hidden className="size-4 text-muted-foreground" />
            <Typography as="p" variant="body">
              {GITHUB_SETTINGS_TEXTS.accountConnected(viewer.githubLogin)}
            </Typography>
          </div>
        ) : (
          <Typography as="p" variant="body" className="text-muted-foreground">
            {GITHUB_SETTINGS_TEXTS.accountLinkedWithoutAccess}
          </Typography>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {!viewer.githubLogin && canLink && (
            <a
              href={linkHref}
              className={buttonVariants({ variant: "outline" })}
            >
              {GITHUB_SETTINGS_TEXTS.reconnectAccountLabel}
            </a>
          )}
          <Button
            variant="destructive"
            type="button"
            onClick={() => setUnlinkOpen(true)}
          >
            {GITHUB_SETTINGS_TEXTS.unlinkAccountLabel}
          </Button>
        </div>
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
    <>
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
      <Dialog open={isUnlinkOpen} onOpenChange={setUnlinkOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {GITHUB_SETTINGS_TEXTS.unlinkAccountConfirmTitle}
            </DialogTitle>
            <DialogDescription>
              {GITHUB_SETTINGS_TEXTS.unlinkAccountConfirmDescription}
            </DialogDescription>
          </DialogHeader>
          {!viewer.hasPassword && (
            <Alert variant="warning">
              <AlertDescription>
                {GITHUB_SETTINGS_TEXTS.unlinkAccountPasswordlessWarning}
              </AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <DialogClose
              render={
                <Button variant="outline" type="button" disabled={isUnlinking}>
                  {GITHUB_SETTINGS_TEXTS.cancelLabel}
                </Button>
              }
            />
            <Button
              variant="destructive"
              type="button"
              disabled={isUnlinking}
              onClick={() => void confirmUnlink()}
            >
              {isUnlinking
                ? GITHUB_SETTINGS_TEXTS.unlinkAccountPendingLabel
                : GITHUB_SETTINGS_TEXTS.unlinkAccountConfirmLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export { GithubAccountCard };
export type { GithubAccountCardProps };
