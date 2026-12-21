"use client";

import { useState } from "react";
import { ExternalLink, GitBranch, GitPullRequest } from "lucide-react";

import {
  useGithubTaskPullRequestsControllerFindForTask,
  type GithubPullRequest,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Badge } from "@/shared/ui/badge";
import { Button, buttonVariants } from "@/shared/ui/button";
import { Card, CardContent, CardHeader } from "@/shared/ui/card";
import { Field, FieldLabel } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";
import { Spinner } from "@/shared/ui/spinner";
import { Typography } from "@/shared/ui/typography";

import { buildGithubAccountLinkUrl } from "../model/github-settings";
import {
  pullRequestChecksLabel,
  pullRequestStateBadge,
  pullRequestStateLabel,
  TASK_PRS_TEXTS,
  taskPullRequestsErrorMessage,
  validatePullRequestUrl,
} from "../model/task-prs";
import {
  useLinkTaskPullRequest,
  useUnlinkTaskPullRequest,
} from "../model/use-task-prs";

type TaskPullRequestsProps = {
  workspaceId: string;
  projectId: string;
  taskId: string;
  archived?: boolean;
};

type PullRequestRowProps = {
  pullRequest: GithubPullRequest;
  isUnlinking: boolean;
  canUnlink: boolean;
  onUnlink: (pullRequestId: string) => void;
};

function PullRequestRow(props: PullRequestRowProps) {
  const { pullRequest, isUnlinking, canUnlink, onUnlink } = props;
  const stateBadge = pullRequestStateBadge(pullRequest.state);

  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <a
            href={pullRequest.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-w-0 items-center gap-1 text-primary underline-offset-4 hover:underline"
          >
            <GitPullRequest aria-hidden className="size-4 shrink-0" />
            <Typography
              as="span"
              variant="body"
              className="min-w-0 break-words"
            >
              #{pullRequest.number} {pullRequest.title}
            </Typography>
            <ExternalLink aria-hidden className="size-3.5 shrink-0" />
          </a>
          <Typography
            as="p"
            variant="body-small"
            className="text-muted-foreground"
          >
            {pullRequest.repository.fullName} · @{pullRequest.author.login}
            {pullRequest.isDraft ? ` · ${TASK_PRS_TEXTS.draft}` : ""}
          </Typography>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={stateBadge}>
            {pullRequestStateLabel(pullRequest.state)}
          </Badge>
          {canUnlink && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isUnlinking}
              aria-label={`${TASK_PRS_TEXTS.unlink} PR #${pullRequest.number} ${pullRequest.title}`}
              onClick={() => onUnlink(pullRequest.id)}
            >
              {isUnlinking ? TASK_PRS_TEXTS.unlinking : TASK_PRS_TEXTS.unlink}
            </Button>
          )}
        </div>
      </div>
      <Typography as="p" variant="body-small" className="text-muted-foreground">
        {pullRequestChecksLabel(pullRequest.checks)}
      </Typography>
    </li>
  );
}

function TaskPullRequests(props: TaskPullRequestsProps) {
  const { workspaceId, projectId, taskId, archived = false } = props;
  const [url, setUrl] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [unlinkError, setUnlinkError] = useState<string | null>(null);
  const [unlinkingId, setUnlinkingId] = useState<string | null>(null);
  const query = useGithubTaskPullRequestsControllerFindForTask(
    workspaceId,
    projectId,
    taskId,
  );
  const { link, isPending: isLinking } = useLinkTaskPullRequest(
    workspaceId,
    projectId,
    taskId,
  );
  const { unlink } = useUnlinkTaskPullRequest(workspaceId, projectId, taskId);

  async function submitLink() {
    const validation = validatePullRequestUrl(url);
    if (!validation.ok) {
      setLinkError(validation.message);
      return;
    }
    setLinkError(null);
    const error = await link(validation.url);
    if (error) {
      setLinkError(error);
      return;
    }
    setUrl("");
  }

  async function submitUnlink(pullRequestId: string) {
    setUnlinkError(null);
    setUnlinkingId(pullRequestId);
    const error = await unlink(pullRequestId);
    setUnlinkingId(null);
    if (error) setUnlinkError(error);
  }

  const access = query.data?.access;
  const pullRequests = query.data?.pullRequests ?? [];
  const githubLinkHref = buildGithubAccountLinkUrl(
    `${ROUTES.workspaceProject(workspaceId, projectId)}?tab=tasks`,
  );
  const canLink = access === "granted" && !archived;
  const canUnlink = access === "granted" && !archived;
  const linkErrorId = `task-pr-url-${taskId}-error`;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <Typography as="h3" variant="heading-subsection">
          {TASK_PRS_TEXTS.title}
        </Typography>
        <GitBranch aria-hidden className="size-4 text-muted-foreground" />
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {archived && (
          <Alert variant="warning">
            <AlertDescription>{TASK_PRS_TEXTS.archivedHint}</AlertDescription>
          </Alert>
        )}
        {query.isPending && (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Spinner />
            <Typography as="p" variant="body-small">
              {TASK_PRS_TEXTS.loading}
            </Typography>
          </div>
        )}
        {query.isError && (
          <Alert variant="destructive">
            <AlertDescription className="flex flex-col items-start gap-2">
              <span>
                {TASK_PRS_TEXTS.loadError}:{" "}
                {taskPullRequestsErrorMessage(query.error)}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void query.refetch()}
              >
                {TASK_PRS_TEXTS.retry}
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {access === "not_connected" && (
          <Alert>
            <AlertDescription>{TASK_PRS_TEXTS.notConnected}</AlertDescription>
          </Alert>
        )}
        {access === "github_not_linked" && (
          <Alert variant="warning">
            <AlertDescription className="flex flex-col items-start gap-2">
              <span>{TASK_PRS_TEXTS.githubNotLinked}</span>
              <a
                href={githubLinkHref}
                className={buttonVariants({ variant: "secondary", size: "sm" })}
              >
                <GitBranch aria-hidden className="size-3.5" />
                {TASK_PRS_TEXTS.connectGithub}
              </a>
            </AlertDescription>
          </Alert>
        )}
        {access === "repository_access_denied" && (
          <Alert variant="destructive">
            <AlertDescription>{TASK_PRS_TEXTS.accessDenied}</AlertDescription>
          </Alert>
        )}
        {access === "granted" && pullRequests.length === 0 && (
          <Typography
            as="p"
            variant="body-small"
            className="text-muted-foreground"
          >
            {TASK_PRS_TEXTS.empty}
          </Typography>
        )}
        {access === "granted" && pullRequests.length > 0 && (
          <ul className="flex flex-col gap-2">
            {pullRequests.map((pullRequest) => (
              <PullRequestRow
                key={pullRequest.id}
                pullRequest={pullRequest}
                canUnlink={canUnlink}
                isUnlinking={unlinkingId === pullRequest.id}
                onUnlink={(id) => void submitUnlink(id)}
              />
            ))}
          </ul>
        )}
        {unlinkError && (
          <Typography
            as="p"
            role="alert"
            variant="body-small"
            className="text-destructive"
          >
            {unlinkError}
          </Typography>
        )}
        {canLink && (
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void submitLink();
            }}
          >
            <Field data-invalid={linkError ? true : undefined}>
              <FieldLabel htmlFor={`task-pr-url-${taskId}`}>
                {TASK_PRS_TEXTS.linkLabel}
              </FieldLabel>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id={`task-pr-url-${taskId}`}
                  variant="app"
                  value={url}
                  placeholder={TASK_PRS_TEXTS.linkPlaceholder}
                  autoComplete="off"
                  aria-invalid={linkError ? true : undefined}
                  aria-describedby={linkError ? linkErrorId : undefined}
                  onChange={(event) => {
                    setUrl(event.target.value);
                    if (linkError) setLinkError(null);
                  }}
                  className="min-w-[16rem] flex-1"
                />
                <Button type="submit" disabled={isLinking}>
                  {isLinking
                    ? TASK_PRS_TEXTS.linking
                    : TASK_PRS_TEXTS.linkSubmit}
                </Button>
              </div>
              {linkError && (
                <Typography
                  as="p"
                  id={linkErrorId}
                  role="alert"
                  variant="body-small"
                  className="text-destructive"
                >
                  {linkError}
                </Typography>
              )}
            </Field>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

export { TaskPullRequests };
export type { TaskPullRequestsProps };
