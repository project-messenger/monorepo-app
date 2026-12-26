"use client";

import {
  normalizeGithubInstallationId,
  useGithubControllerFindSettings,
} from "@/shared/api";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Spinner } from "@/shared/ui/spinner";
import { Typography } from "@/shared/ui/typography";

import {
  GITHUB_SETTINGS_TEXTS,
  githubSettingsErrorMessage,
} from "../model/github-settings";
import { GithubAccountCard } from "./github-account-card";
import { GithubConnectForm } from "./github-connect-form";
import { GithubConnectionEditor } from "./github-connection-editor";

type GithubSettingsPanelProps = {
  workspaceId: string;
  projectId: string;
  canManage: boolean;
  initialInstallationId?: string;
  githubResult?: string;
};

function GithubSettingsPanel(props: GithubSettingsPanelProps) {
  const {
    workspaceId,
    projectId,
    canManage,
    initialInstallationId,
    githubResult,
  } = props;

  return (
    <section
      aria-labelledby="github-settings-title"
      className="flex flex-col gap-6"
    >
      <div className="flex flex-col gap-1">
        <Typography as="h2" id="github-settings-title">
          {GITHUB_SETTINGS_TEXTS.title}
        </Typography>
        <Typography as="p" variant="body" className="text-muted-foreground">
          {canManage
            ? GITHUB_SETTINGS_TEXTS.description
            : GITHUB_SETTINGS_TEXTS.adminOnly}
        </Typography>
      </div>
      {canManage && (
        <GithubSettingsAccess
          workspaceId={workspaceId}
          projectId={projectId}
          initialInstallationId={initialInstallationId}
          githubResult={githubResult}
        />
      )}
    </section>
  );
}

type GithubSettingsAccessProps = {
  workspaceId: string;
  projectId: string;
  initialInstallationId?: string;
  githubResult?: string;
};

function SettingsErrorAlert(props: { error: unknown; onRetry: () => void }) {
  const { error, onRetry } = props;
  return (
    <Alert variant="destructive">
      <AlertDescription className="flex flex-col items-start gap-2">
        <span>
          {GITHUB_SETTINGS_TEXTS.settingsError}:{" "}
          {githubSettingsErrorMessage(error)}
        </span>
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>
          {GITHUB_SETTINGS_TEXTS.retryLabel}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

function GithubSettingsAccess(props: GithubSettingsAccessProps) {
  const { workspaceId, projectId, initialInstallationId, githubResult } = props;
  const settingsQuery = useGithubControllerFindSettings(workspaceId, projectId);
  const normalizedInstallationId = normalizeGithubInstallationId(
    initialInstallationId,
  );

  const settings = settingsQuery.data;
  if (settings === undefined) {
    if (settingsQuery.isError) {
      return (
        <SettingsErrorAlert
          error={settingsQuery.error}
          onRetry={() => void settingsQuery.refetch()}
        />
      );
    }
    return (
      <div className="flex items-center gap-2 text-muted-foreground">
        <Spinner />
        <Typography as="p" variant="body-small">
          {GITHUB_SETTINGS_TEXTS.settingsLoading}
        </Typography>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {settingsQuery.isError && (
        <SettingsErrorAlert
          error={settingsQuery.error}
          onRetry={() => void settingsQuery.refetch()}
        />
      )}
      {!settings.configured && (
        <Alert variant="warning">
          <AlertDescription>
            {GITHUB_SETTINGS_TEXTS.notConfigured}
          </AlertDescription>
        </Alert>
      )}
      {settings.connection ? (
        <GithubConnectionEditor
          key={`${settings.connection.id}:${settings.connection.version}`}
          workspaceId={workspaceId}
          projectId={projectId}
          connection={settings.connection}
          accountCard={
            <GithubAccountCard
              workspaceId={workspaceId}
              projectId={projectId}
              viewer={settings.viewer}
              canLink={settings.configured}
              initialInstallationId={normalizedInstallationId}
              result={githubResult}
            />
          }
        />
      ) : (
        <>
          <GithubAccountCard
            workspaceId={workspaceId}
            projectId={projectId}
            viewer={settings.viewer}
            canLink={settings.configured}
            initialInstallationId={normalizedInstallationId}
            result={githubResult}
          />
          {settings.configured && (
            <GithubConnectForm
              workspaceId={workspaceId}
              projectId={projectId}
              installUrl={settings.installUrl}
              hasGithubAccount={settings.viewer.githubLogin !== null}
              initialInstallationId={normalizedInstallationId}
            />
          )}
        </>
      )}
    </div>
  );
}

export { GithubSettingsPanel };
export type { GithubSettingsPanelProps };
