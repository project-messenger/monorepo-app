"use client";

import { useState } from "react";

import { normalizeGithubInstallationId } from "@/shared/api";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button, buttonVariants } from "@/shared/ui/button";
import { Card, CardContent, CardHeader } from "@/shared/ui/card";
import { Field, FieldLabel } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";
import { SingleSelect } from "@/shared/ui/single-select";
import { Spinner } from "@/shared/ui/spinner";
import { Typography } from "@/shared/ui/typography";

import {
  GITHUB_SETTINGS_TEXTS,
  githubSettingsErrorMessage,
} from "../model/github-settings";
import { useGithubConnect } from "../model/use-github-settings";
import {
  useChannelsControllerFindAll,
  useGithubControllerListInstallationRepositories,
} from "@/shared/api";

type GithubConnectFormProps = {
  workspaceId: string;
  projectId: string;
  installUrl: string | null;
  initialInstallationId?: string;
};

function GithubConnectForm(props: GithubConnectFormProps) {
  const { workspaceId, projectId, installUrl, initialInstallationId } = props;
  const initial = normalizeGithubInstallationId(initialInstallationId);
  const [installationInput, setInstallationInput] = useState(initial ?? "");
  const [loadedInstallationId, setLoadedInstallationId] = useState<
    string | null
  >(initial ?? null);
  const [installationError, setInstallationError] = useState<string | null>(
    null,
  );
  const [repositoryError, setRepositoryError] = useState<string | null>(null);
  const [channelError, setChannelError] = useState<string | null>(null);
  const [repositoryId, setRepositoryId] = useState<string | null>(null);
  const [channelId, setChannelId] = useState<string | null>(null);

  const normalizedInput = normalizeGithubInstallationId(installationInput);
  const inputMatchesLoaded =
    loadedInstallationId !== null && normalizedInput === loadedInstallationId;
  const repositoriesQuery = useGithubControllerListInstallationRepositories(
    workspaceId,
    projectId,
    loadedInstallationId ?? "",
    { query: { enabled: loadedInstallationId !== null } },
  );
  const channelsQuery = useChannelsControllerFindAll(workspaceId, projectId);
  const { connect, isPending } = useGithubConnect(workspaceId, projectId);

  function changeInstallationInput(value: string) {
    setInstallationInput(value);
    setInstallationError(null);
    setRepositoryError(null);
    if (normalizeGithubInstallationId(value) !== loadedInstallationId) {
      setRepositoryId(null);
    }
  }

  function findRepositories() {
    if (installationInput.trim().length === 0) {
      setInstallationError(GITHUB_SETTINGS_TEXTS.installationIdRequired);
      return;
    }
    const normalized = normalizeGithubInstallationId(installationInput);
    if (!normalized) {
      setInstallationError(GITHUB_SETTINGS_TEXTS.installationIdInvalid);
      return;
    }
    setInstallationError(null);
    setRepositoryError(null);
    if (normalized === loadedInstallationId) {
      void repositoriesQuery.refetch();
      return;
    }
    setLoadedInstallationId(normalized);
    setRepositoryId(null);
  }

  async function submit() {
    if (installationInput.trim().length === 0) {
      setInstallationError(GITHUB_SETTINGS_TEXTS.installationIdRequired);
      return;
    }
    if (!normalizedInput) {
      setInstallationError(GITHUB_SETTINGS_TEXTS.installationIdInvalid);
      return;
    }
    if (!inputMatchesLoaded) {
      setInstallationError(GITHUB_SETTINGS_TEXTS.repositoriesNotLoaded);
      return;
    }
    const missingRepository = repositoryId === null;
    const missingChannel = channelId === null;
    setRepositoryError(
      missingRepository ? GITHUB_SETTINGS_TEXTS.repositoryRequired : null,
    );
    setChannelError(
      missingChannel ? GITHUB_SETTINGS_TEXTS.channelRequired : null,
    );
    if (missingRepository || missingChannel) return;
    await connect({
      installationId: loadedInstallationId,
      repositoryId,
      channelId,
    });
  }

  const repositories = inputMatchesLoaded ? (repositoriesQuery.data ?? []) : [];
  const channels = channelsQuery.data ?? [];
  const repositoryOptions = repositories.map((repository) => ({
    value: repository.id,
    label: `${repository.fullName} · ${
      repository.isPrivate
        ? GITHUB_SETTINGS_TEXTS.privateRepository
        : GITHUB_SETTINGS_TEXTS.publicRepository
    }`,
  }));
  const channelOptions = channels.map((channel) => ({
    value: channel.id,
    label: channel.name,
  }));
  const repositoriesError =
    repositoriesQuery.error !== null
      ? githubSettingsErrorMessage(repositoriesQuery.error)
      : null;
  const channelsError =
    channelsQuery.error !== null
      ? githubSettingsErrorMessage(channelsQuery.error)
      : null;
  const showRepositories =
    inputMatchesLoaded &&
    !repositoriesQuery.isFetching &&
    repositoriesError === null &&
    repositoriesQuery.isSuccess &&
    repositories.length > 0;

  return (
    <div className="flex flex-col gap-4">
      {installUrl && (
        <Card>
          <CardHeader>
            <Typography as="h2" variant="heading-subsection">
              {GITHUB_SETTINGS_TEXTS.installTitle}
            </Typography>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Typography as="p" variant="body" className="text-muted-foreground">
              {GITHUB_SETTINGS_TEXTS.installDescription}
            </Typography>
            <a
              href={installUrl}
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({
                variant: "secondary",
                className: "w-fit",
              })}
            >
              {GITHUB_SETTINGS_TEXTS.installAppLabel}
            </a>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <Typography as="h2" variant="heading-subsection">
            {GITHUB_SETTINGS_TEXTS.connectTitle}
          </Typography>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Field data-invalid={installationError ? true : undefined}>
            <FieldLabel htmlFor="github-installation-id">
              {GITHUB_SETTINGS_TEXTS.installationIdLabel}
            </FieldLabel>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="github-installation-id"
                variant="app"
                value={installationInput}
                placeholder={GITHUB_SETTINGS_TEXTS.installationIdPlaceholder}
                autoComplete="off"
                inputMode="numeric"
                aria-invalid={installationError ? true : undefined}
                onChange={(event) =>
                  changeInstallationInput(event.target.value)
                }
                className="max-w-[18rem]"
              />
              <Button
                variant="outline"
                type="button"
                onClick={findRepositories}
              >
                {GITHUB_SETTINGS_TEXTS.findRepositoriesLabel}
              </Button>
            </div>
            {installationError && (
              <Typography
                as="p"
                role="alert"
                variant="body-small"
                className="text-destructive"
              >
                {installationError}
              </Typography>
            )}
          </Field>

          {inputMatchesLoaded && repositoriesQuery.isFetching && (
            <div className="flex items-center gap-2 text-muted-foreground">
              <Spinner />
              <Typography as="p" variant="body-small">
                {GITHUB_SETTINGS_TEXTS.repositoriesLoading}
              </Typography>
            </div>
          )}
          {inputMatchesLoaded && repositoriesError && (
            <Alert variant="destructive">
              <AlertDescription className="flex flex-col items-start gap-2">
                <span>
                  {GITHUB_SETTINGS_TEXTS.repositoriesError}: {repositoriesError}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void repositoriesQuery.refetch()}
                >
                  {GITHUB_SETTINGS_TEXTS.retryLabel}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {inputMatchesLoaded &&
            !repositoriesQuery.isFetching &&
            repositoriesError === null &&
            repositoriesQuery.isSuccess &&
            repositories.length === 0 && (
              <Typography
                as="p"
                variant="body-small"
                className="text-muted-foreground"
              >
                {GITHUB_SETTINGS_TEXTS.repositoriesEmpty}
              </Typography>
            )}

          {showRepositories && (
            <Field data-invalid={repositoryError ? true : undefined}>
              <FieldLabel htmlFor="github-repository">
                {GITHUB_SETTINGS_TEXTS.repositoriesTitle}
              </FieldLabel>
              <SingleSelect
                id="github-repository"
                variant="app"
                options={repositoryOptions}
                value={repositoryId ?? undefined}
                placeholder={GITHUB_SETTINGS_TEXTS.repositoriesTitle}
                invalid={repositoryError !== null}
                onValueChange={(value) => {
                  setRepositoryId(value);
                  setRepositoryError(null);
                }}
              />
              {repositoryError && (
                <Typography
                  as="p"
                  role="alert"
                  variant="body-small"
                  className="text-destructive"
                >
                  {repositoryError}
                </Typography>
              )}
            </Field>
          )}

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
                <span>
                  {GITHUB_SETTINGS_TEXTS.channelsError}: {channelsError}
                </span>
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
            <Typography
              as="p"
              variant="body-small"
              className="text-muted-foreground"
            >
              {GITHUB_SETTINGS_TEXTS.channelsEmpty}
            </Typography>
          )}
          {channels.length > 0 && (
            <Field data-invalid={channelError ? true : undefined}>
              <FieldLabel htmlFor="github-channel">
                {GITHUB_SETTINGS_TEXTS.channelLabel}
              </FieldLabel>
              <SingleSelect
                id="github-channel"
                variant="app"
                options={channelOptions}
                value={channelId ?? undefined}
                placeholder={GITHUB_SETTINGS_TEXTS.channelLabel}
                invalid={channelError !== null}
                onValueChange={(value) => {
                  setChannelId(value);
                  setChannelError(null);
                }}
              />
              {channelError && (
                <Typography
                  as="p"
                  role="alert"
                  variant="body-small"
                  className="text-destructive"
                >
                  {channelError}
                </Typography>
              )}
            </Field>
          )}

          <Button
            type="button"
            className="w-fit"
            disabled={isPending}
            onClick={() => void submit()}
          >
            {isPending
              ? GITHUB_SETTINGS_TEXTS.connectingLabel
              : GITHUB_SETTINGS_TEXTS.connectLabel}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

export { GithubConnectForm };
export type { GithubConnectFormProps };
