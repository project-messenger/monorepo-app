"use client";

import { useState } from "react";

import {
  normalizeGithubInstallationId,
  useChannelsControllerFindAll,
  useGithubControllerListInstallationRepositories,
  useGithubControllerListInstallations,
} from "@/shared/api";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button, buttonVariants } from "@/shared/ui/button";
import { Card, CardContent, CardHeader } from "@/shared/ui/card";
import { Field, FieldLabel } from "@/shared/ui/field";
import { SingleSelect } from "@/shared/ui/single-select";
import { Spinner } from "@/shared/ui/spinner";
import { Typography } from "@/shared/ui/typography";

import {
  buildGithubAccountLinkUrl,
  GITHUB_SETTINGS_TEXTS,
  githubAccountReturnToPath,
  githubSettingsErrorMessage,
  isGithubAuthorizationRequiredError,
  resolveActiveInstallationId,
} from "../model/github-settings";
import { useGithubConnect } from "../model/use-github-settings";

type GithubConnectFormProps = {
  workspaceId: string;
  projectId: string;
  installUrl: string | null;
  hasGithubAccount: boolean;
  initialInstallationId?: string;
};

function LoadingRow(props: { text: string }) {
  const { text } = props;
  return (
    <div className="flex items-center gap-2 text-muted-foreground">
      <Spinner />
      <Typography as="p" variant="body-small">
        {text}
      </Typography>
    </div>
  );
}

function ReconnectGithubLink(props: { href: string }) {
  return (
    <a
      href={props.href}
      className={buttonVariants({
        size: "sm",
        variant: "outline",
      })}
    >
      {GITHUB_SETTINGS_TEXTS.reconnectAccountLabel}
    </a>
  );
}

function GithubConnectForm(props: GithubConnectFormProps) {
  const {
    workspaceId,
    projectId,
    installUrl,
    hasGithubAccount,
    initialInstallationId,
  } = props;
  const initial = normalizeGithubInstallationId(initialInstallationId);
  const [selectedInstallationId, setSelectedInstallationId] = useState<
    string | null
  >(initial ?? null);
  const [repositoryId, setRepositoryId] = useState<string | null>(null);
  const [channelId, setChannelId] = useState<string | null>(null);
  const [installationError, setInstallationError] = useState<string | null>(
    null,
  );
  const [repositoryError, setRepositoryError] = useState<{
    installationId: string;
    message: string;
  } | null>(null);
  const [channelError, setChannelError] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<unknown>(null);

  const installationsQuery = useGithubControllerListInstallations(
    workspaceId,
    projectId,
    { query: { enabled: hasGithubAccount } },
  );
  const installations = installationsQuery.data ?? [];
  // Репозитории грузим только после списка установок: ID из Setup URL
  // предвыбирает установку, если она есть, иначе берётся первая доступная.
  // Закэшированный список остаётся рабочим, если обновление упало.
  const installationsLoaded = installationsQuery.data !== undefined;
  const activeInstallationId = resolveActiveInstallationId({
    hasGithubAccount,
    selectedInstallationId,
    installations,
    installationsLoaded,
  });
  const repositoriesQuery = useGithubControllerListInstallationRepositories(
    workspaceId,
    projectId,
    activeInstallationId ?? "",
    {
      query: {
        enabled: installationsLoaded && activeInstallationId !== null,
      },
    },
  );
  const repositories = repositoriesQuery.data ?? [];
  const selectedRepositoryId =
    !repositoriesQuery.isError &&
    repositoryId !== null &&
    repositories.some((repository) => repository.id === repositoryId)
      ? repositoryId
      : null;
  const repositoryErrorMessage =
    repositoryError?.installationId === activeInstallationId
      ? repositoryError.message
      : null;
  const channelsQuery = useChannelsControllerFindAll(workspaceId, projectId, {
    query: { enabled: hasGithubAccount },
  });
  const { connect, isPending } = useGithubConnect(workspaceId, projectId);
  const reconnectHref = buildGithubAccountLinkUrl(
    githubAccountReturnToPath(
      workspaceId,
      projectId,
      activeInstallationId ?? initial ?? undefined,
    ),
  );

  function changeInstallation(value: string) {
    setSelectedInstallationId(value);
    setInstallationError(null);
    setRepositoryError(null);
    setRepositoryId(null);
  }

  async function submit() {
    if (authorizationRequired) return;
    if (activeInstallationId === null) {
      setInstallationError(GITHUB_SETTINGS_TEXTS.installationRequired);
      return;
    }
    const missingRepository = selectedRepositoryId === null;
    const missingChannel = channelId === null;
    setInstallationError(null);
    setRepositoryError(
      missingRepository
        ? {
            installationId: activeInstallationId,
            message: GITHUB_SETTINGS_TEXTS.repositoryRequired,
          }
        : null,
    );
    setChannelError(
      missingChannel ? GITHUB_SETTINGS_TEXTS.channelRequired : null,
    );
    if (
      missingRepository ||
      missingChannel ||
      selectedRepositoryId === null ||
      channelId === null
    ) {
      return;
    }
    setConnectError(null);
    const result = await connect({
      installationId: activeInstallationId,
      repositoryId: selectedRepositoryId,
      channelId,
    });
    if (!result.ok) setConnectError(result.error);
  }

  const channels = channelsQuery.data ?? [];
  const installationsError =
    installationsQuery.error !== null
      ? githubSettingsErrorMessage(installationsQuery.error)
      : null;
  const repositoriesError =
    repositoriesQuery.error !== null
      ? githubSettingsErrorMessage(repositoriesQuery.error)
      : null;
  const channelsError =
    channelsQuery.error !== null
      ? githubSettingsErrorMessage(channelsQuery.error)
      : null;
  const installationsAuthorizationRequired = isGithubAuthorizationRequiredError(
    installationsQuery.error,
  );
  const repositoriesAuthorizationRequired = isGithubAuthorizationRequiredError(
    repositoriesQuery.error,
  );
  const connectAuthorizationRequired =
    connectError !== null && isGithubAuthorizationRequiredError(connectError);
  const authorizationRequired =
    installationsAuthorizationRequired ||
    repositoriesAuthorizationRequired ||
    connectAuthorizationRequired;
  // Одну ссылку восстановления доступа показываем только в одном месте,
  // даже если GitHub-токен истёк сразу в нескольких запросах.
  const showInstallationsReconnect = installationsAuthorizationRequired;
  const showRepositoriesReconnect =
    repositoriesAuthorizationRequired && !showInstallationsReconnect;
  const showConnectReconnect =
    connectAuthorizationRequired &&
    !showInstallationsReconnect &&
    !showRepositoriesReconnect;
  const installationOptions = installations.map((installation) => ({
    value: installation.id,
    label: `${installation.accountLogin} · ${installation.accountType}`,
  }));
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
          {!hasGithubAccount ? (
            <Typography as="p" variant="body" className="text-muted-foreground">
              {GITHUB_SETTINGS_TEXTS.installationsAccountRequired}
            </Typography>
          ) : (
            <>
              {installationsQuery.isPending && (
                <LoadingRow text={GITHUB_SETTINGS_TEXTS.installationsLoading} />
              )}
              {installationsQuery.isError && (
                <Alert variant="destructive">
                  <AlertDescription className="flex flex-col items-start gap-2">
                    <span>
                      {GITHUB_SETTINGS_TEXTS.installationsError}:{" "}
                      {installationsError}
                    </span>
                    {showInstallationsReconnect && (
                      <ReconnectGithubLink href={reconnectHref} />
                    )}
                    {!installationsAuthorizationRequired && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void installationsQuery.refetch()}
                      >
                        {GITHUB_SETTINGS_TEXTS.retryLabel}
                      </Button>
                    )}
                  </AlertDescription>
                </Alert>
              )}
              {installationsQuery.isSuccess && installations.length === 0 && (
                <div className="flex flex-col items-start gap-2">
                  <Typography
                    as="p"
                    variant="body"
                    className="text-muted-foreground"
                  >
                    {GITHUB_SETTINGS_TEXTS.installationsEmpty}
                  </Typography>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void installationsQuery.refetch()}
                  >
                    {GITHUB_SETTINGS_TEXTS.refreshInstallationsLabel}
                  </Button>
                </div>
              )}
              {installations.length > 0 && (
                <Field data-invalid={installationError ? true : undefined}>
                  <FieldLabel htmlFor="github-installation">
                    {GITHUB_SETTINGS_TEXTS.installationLabel}
                  </FieldLabel>
                  <div className="flex flex-wrap items-center gap-2">
                    <SingleSelect
                      id="github-installation"
                      variant="app"
                      options={installationOptions}
                      value={activeInstallationId ?? undefined}
                      placeholder={GITHUB_SETTINGS_TEXTS.installationLabel}
                      invalid={installationError !== null}
                      onValueChange={changeInstallation}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      disabled={installationsQuery.isFetching}
                      onClick={() => void installationsQuery.refetch()}
                    >
                      {GITHUB_SETTINGS_TEXTS.refreshInstallationsLabel}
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
              )}

              {activeInstallationId !== null && (
                <>
                  {repositoriesQuery.isPending && (
                    <LoadingRow
                      text={GITHUB_SETTINGS_TEXTS.repositoriesLoading}
                    />
                  )}
                  {repositoriesQuery.isError && (
                    <Alert variant="destructive">
                      <AlertDescription className="flex flex-col items-start gap-2">
                        <span>
                          {GITHUB_SETTINGS_TEXTS.repositoriesError}:{" "}
                          {repositoriesError}
                        </span>
                        {showRepositoriesReconnect && (
                          <ReconnectGithubLink href={reconnectHref} />
                        )}
                        {!repositoriesAuthorizationRequired && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => void repositoriesQuery.refetch()}
                          >
                            {GITHUB_SETTINGS_TEXTS.retryLabel}
                          </Button>
                        )}
                      </AlertDescription>
                    </Alert>
                  )}
                  {repositoriesQuery.isSuccess && repositories.length === 0 && (
                    <Typography
                      as="p"
                      variant="body-small"
                      className="text-muted-foreground"
                    >
                      {GITHUB_SETTINGS_TEXTS.repositoriesEmpty}
                    </Typography>
                  )}
                  {repositories.length > 0 && !repositoriesQuery.isError && (
                    <Field
                      data-invalid={repositoryErrorMessage ? true : undefined}
                    >
                      <FieldLabel htmlFor="github-repository">
                        {GITHUB_SETTINGS_TEXTS.repositoriesTitle}
                      </FieldLabel>
                      <SingleSelect
                        id="github-repository"
                        variant="app"
                        options={repositoryOptions}
                        value={selectedRepositoryId ?? undefined}
                        placeholder={GITHUB_SETTINGS_TEXTS.repositoriesTitle}
                        invalid={repositoryErrorMessage !== null}
                        onValueChange={(value) => {
                          setRepositoryId(value);
                          setRepositoryError(null);
                        }}
                      />
                      {repositoryErrorMessage && (
                        <Typography
                          as="p"
                          role="alert"
                          variant="body-small"
                          className="text-destructive"
                        >
                          {repositoryErrorMessage}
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

                  {connectError !== null && (
                    <Alert variant="destructive">
                      <AlertDescription className="flex flex-col items-start gap-2">
                        <span>{githubSettingsErrorMessage(connectError)}</span>
                        {showConnectReconnect && (
                          <ReconnectGithubLink href={reconnectHref} />
                        )}
                      </AlertDescription>
                    </Alert>
                  )}

                  {!repositoriesQuery.isError && (
                    <Button
                      type="button"
                      className="w-fit"
                      disabled={isPending || authorizationRequired}
                      onClick={() => void submit()}
                    >
                      {isPending
                        ? GITHUB_SETTINGS_TEXTS.connectingLabel
                        : GITHUB_SETTINGS_TEXTS.connectLabel}
                    </Button>
                  )}
                </>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export { GithubConnectForm };
export type { GithubConnectFormProps };
