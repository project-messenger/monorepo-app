"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { ExternalLink } from "lucide-react";

import type { GithubConnection } from "@/shared/api";
import {
  useChannelsControllerFindAll,
  useTasksControllerFindStatuses,
} from "@/shared/api";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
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
import { Field, FieldLabel } from "@/shared/ui/field";
import { SingleSelect } from "@/shared/ui/single-select";
import { Typography } from "@/shared/ui/typography";

import {
  buildGithubConnectionUpdate,
  fromStatusSelectValue,
  GITHUB_SETTINGS_TEXTS,
  statusSelectOptions,
  toStatusSelectValue,
} from "../model/github-settings";
import {
  useGithubDisconnect,
  useGithubUpdate,
} from "../model/use-github-settings";

type GithubConnectionEditorProps = {
  workspaceId: string;
  projectId: string;
  connection: GithubConnection;
  /** Карточка подключённого GitHub-аккаунта в боковой колонке. */
  accountCard: ReactNode;
};

function GithubConnectionEditor(props: GithubConnectionEditorProps) {
  const { workspaceId, projectId, connection, accountCard } = props;
  const [channelId, setChannelId] = useState(connection.channelId);
  const [openedStatusId, setOpenedStatusId] = useState(
    toStatusSelectValue(connection.autoTransitions.openedStatusId),
  );
  const [reopenedStatusId, setReopenedStatusId] = useState(
    toStatusSelectValue(connection.autoTransitions.reopenedStatusId),
  );
  const [mergedStatusId, setMergedStatusId] = useState(
    toStatusSelectValue(connection.autoTransitions.mergedStatusId),
  );
  const [closedStatusId, setClosedStatusId] = useState(
    toStatusSelectValue(connection.autoTransitions.closedStatusId),
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isDisconnectOpen, setDisconnectOpen] = useState(false);

  const channelsQuery = useChannelsControllerFindAll(workspaceId, projectId);
  const statusesQuery = useTasksControllerFindStatuses(workspaceId, projectId);
  const { update, isPending: isUpdating } = useGithubUpdate(
    workspaceId,
    projectId,
  );
  const { disconnect, isPending: isDisconnecting } = useGithubDisconnect(
    workspaceId,
    projectId,
  );

  const channels = channelsQuery.data ?? [];
  const statuses = statusesQuery.data ?? [];
  const channelOptions = channels.map((channel) => ({
    value: channel.id,
    label: channel.name,
  }));
  const statusOptions = statusSelectOptions(statuses);
  const canEditStatuses = statusesQuery.isSuccess;
  const updateRequest = buildGithubConnectionUpdate(connection, {
    channelId,
    autoTransitions: {
      openedStatusId: fromStatusSelectValue(openedStatusId),
      reopenedStatusId: fromStatusSelectValue(reopenedStatusId),
      mergedStatusId: fromStatusSelectValue(mergedStatusId),
      closedStatusId: fromStatusSelectValue(closedStatusId),
    },
  });
  const canSave =
    channelsQuery.isSuccess &&
    channels.length > 0 &&
    statusesQuery.isSuccess &&
    updateRequest !== null &&
    !isUpdating;

  async function save() {
    if (!channels.some((channel) => channel.id === channelId)) {
      setValidationError(GITHUB_SETTINGS_TEXTS.channelRequired);
      return;
    }
    if (updateRequest === null) return;
    setValidationError(null);
    await update(updateRequest);
  }

  async function confirmDisconnect() {
    const ok = await disconnect({
      expectedConnectionId: connection.id,
      expectedVersion: connection.version,
    });
    if (ok) setDisconnectOpen(false);
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <Typography as="h2" variant="heading-subsection">
              {GITHUB_SETTINGS_TEXTS.connectionTitle}
            </Typography>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={connection.repository.htmlUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
                aria-label={GITHUB_SETTINGS_TEXTS.openRepository(
                  connection.repository.fullName,
                )}
              >
                <Typography as="span" variant="body">
                  {connection.repository.fullName}
                </Typography>
                <ExternalLink aria-hidden className="size-4" />
              </a>
              <Badge variant="secondary">
                {connection.repository.isPrivate
                  ? GITHUB_SETTINGS_TEXTS.privateRepository
                  : GITHUB_SETTINGS_TEXTS.publicRepository}
              </Badge>
            </div>
          </div>
        </CardHeader>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card>
          <CardHeader>
            <Typography as="h2" variant="heading-subsection">
              {GITHUB_SETTINGS_TEXTS.rulesTitle}
            </Typography>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {channelsQuery.isPending && (
              <Typography
                as="p"
                variant="body-small"
                className="text-muted-foreground"
              >
                {GITHUB_SETTINGS_TEXTS.channelsLoading}
              </Typography>
            )}
            {channelsQuery.isError && (
              <Alert variant="destructive">
                <AlertDescription className="flex flex-col items-start gap-2">
                  <span>{GITHUB_SETTINGS_TEXTS.channelsError}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void channelsQuery.refetch()}
                  >
                    {GITHUB_SETTINGS_TEXTS.retryLabel}
                  </Button>
                </AlertDescription>
              </Alert>
            )}
            {channelsQuery.isSuccess && channels.length === 0 && (
              <Alert>
                <AlertDescription>
                  {GITHUB_SETTINGS_TEXTS.channelsEmpty}
                </AlertDescription>
              </Alert>
            )}
            {channels.length > 0 && (
              <Field data-invalid={validationError ? true : undefined}>
                <FieldLabel htmlFor="github-connected-channel">
                  {GITHUB_SETTINGS_TEXTS.channelLabel}
                </FieldLabel>
                <SingleSelect
                  id="github-connected-channel"
                  variant="settings"
                  options={channelOptions}
                  value={channelId}
                  disabled={isUpdating}
                  invalid={validationError !== null}
                  onValueChange={(value) => {
                    setChannelId(value);
                    setValidationError(null);
                  }}
                />
                {validationError && (
                  <Typography
                    as="p"
                    role="alert"
                    variant="body-small"
                    className="text-destructive"
                  >
                    {validationError}
                  </Typography>
                )}
              </Field>
            )}

            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <Typography as="h3" variant="heading-subsection">
                  {GITHUB_SETTINGS_TEXTS.autoTransitionsTitle}
                </Typography>
                <Typography
                  as="p"
                  variant="body-small"
                  className="text-muted-foreground"
                >
                  {GITHUB_SETTINGS_TEXTS.autoTransitionsDescription}
                </Typography>
              </div>
              {statusesQuery.isPending && (
                <Typography
                  as="p"
                  variant="body-small"
                  className="text-muted-foreground"
                >
                  {GITHUB_SETTINGS_TEXTS.statusesLoading}
                </Typography>
              )}
              {statusesQuery.isError && (
                <Alert variant="destructive">
                  <AlertDescription className="flex flex-col items-start gap-2">
                    <span>{GITHUB_SETTINGS_TEXTS.statusesError}</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void statusesQuery.refetch()}
                    >
                      {GITHUB_SETTINGS_TEXTS.retryLabel}
                    </Button>
                  </AlertDescription>
                </Alert>
              )}
              <div className="grid gap-4 md:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="github-opened-status">
                    {GITHUB_SETTINGS_TEXTS.openedLabel}
                  </FieldLabel>
                  <SingleSelect
                    id="github-opened-status"
                    variant="settings"
                    options={statusOptions}
                    value={openedStatusId}
                    disabled={!canEditStatuses || isUpdating}
                    onValueChange={setOpenedStatusId}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="github-reopened-status">
                    {GITHUB_SETTINGS_TEXTS.reopenedLabel}
                  </FieldLabel>
                  <SingleSelect
                    id="github-reopened-status"
                    variant="settings"
                    options={statusOptions}
                    value={reopenedStatusId}
                    disabled={!canEditStatuses || isUpdating}
                    onValueChange={setReopenedStatusId}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="github-merged-status">
                    {GITHUB_SETTINGS_TEXTS.mergedLabel}
                  </FieldLabel>
                  <SingleSelect
                    id="github-merged-status"
                    variant="settings"
                    options={statusOptions}
                    value={mergedStatusId}
                    disabled={!canEditStatuses || isUpdating}
                    onValueChange={setMergedStatusId}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="github-closed-status">
                    {GITHUB_SETTINGS_TEXTS.closedLabel}
                  </FieldLabel>
                  <SingleSelect
                    id="github-closed-status"
                    variant="settings"
                    options={statusOptions}
                    value={closedStatusId}
                    disabled={!canEditStatuses || isUpdating}
                    onValueChange={setClosedStatusId}
                  />
                </Field>
              </div>
            </div>

            <Button
              type="button"
              className="w-fit"
              disabled={!canSave}
              onClick={() => void save()}
            >
              {isUpdating
                ? GITHUB_SETTINGS_TEXTS.savingLabel
                : GITHUB_SETTINGS_TEXTS.saveLabel}
            </Button>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6">
          {accountCard}
          <Card>
            <CardHeader>
              <Typography as="h2" variant="heading-subsection">
                {GITHUB_SETTINGS_TEXTS.dangerTitle}
              </Typography>
            </CardHeader>
            <CardContent className="flex flex-col items-start gap-3">
              <Typography
                as="p"
                variant="body-small"
                className="text-muted-foreground"
              >
                {GITHUB_SETTINGS_TEXTS.disconnectConfirmDescription}
              </Typography>
              <Button
                variant="destructive"
                type="button"
                onClick={() => setDisconnectOpen(true)}
              >
                {GITHUB_SETTINGS_TEXTS.disconnectLabel}
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={isDisconnectOpen} onOpenChange={setDisconnectOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {GITHUB_SETTINGS_TEXTS.disconnectConfirmTitle}
            </DialogTitle>
            <DialogDescription>
              {GITHUB_SETTINGS_TEXTS.disconnectConfirmDescription}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose
              render={
                <Button variant="outline" type="button">
                  {GITHUB_SETTINGS_TEXTS.cancelLabel}
                </Button>
              }
            />
            <Button
              variant="destructive"
              type="button"
              disabled={isDisconnecting}
              onClick={() => void confirmDisconnect()}
            >
              {GITHUB_SETTINGS_TEXTS.disconnectConfirmLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export { GithubConnectionEditor };
export type { GithubConnectionEditorProps };
