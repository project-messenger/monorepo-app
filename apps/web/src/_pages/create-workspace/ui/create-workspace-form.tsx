"use client";

import { useCreateWorkspaceForm } from "../model/use-create-workspace-form";
import { CreateWorkspaceActions } from "./create-workspace-actions";
import { WorkspaceFormHeading } from "./workspace-form-heading";
import { WorkspaceFormDescription } from "./workspace-form-description";
import { WorkspaceInvitationsError } from "./workspace-invitations-error";
import { WorkspaceInvitationsNotice } from "./workspace-invitations-notice";
import { WorkspaceNameField } from "./workspace-name-field";
import { WorkspaceOwnerRole } from "./workspace-owner-role";
import { WorkspaceSetupSteps } from "./workspace-setup-steps";

export function CreateWorkspaceForm() {
  const {
    handleFormSubmit,
    registerName,
    nameError,
    isCreateDisabled,
    isCreating,
    invitations,
    showInvitationsError,
    showInvitationsNotice,
    isInvitationsRetrying,
    retryInvitations,
  } = useCreateWorkspaceForm();

  return (
    <form
      className="mx-auto flex min-h-[calc(100svh-3rem)] w-full max-w-[35rem] flex-col gap-10 py-12"
      onSubmit={handleFormSubmit}
    >
      <WorkspaceSetupSteps />
      <section className="flex flex-col gap-4">
        <WorkspaceFormHeading />
        {showInvitationsError && (
          <WorkspaceInvitationsError
            isRetrying={isInvitationsRetrying}
            onRetry={retryInvitations}
          />
        )}
        {showInvitationsNotice && invitations && (
          <WorkspaceInvitationsNotice invitations={invitations} />
        )}
        <WorkspaceFormDescription />
      </section>
      <WorkspaceNameField error={nameError} register={registerName} />
      <WorkspaceOwnerRole />
      <CreateWorkspaceActions
        isCreateDisabled={isCreateDisabled}
        isCreating={isCreating}
      />
    </form>
  );
}
