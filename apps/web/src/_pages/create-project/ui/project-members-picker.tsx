"use client";

import { useMemo, useState } from "react";
import type { WorkspaceMember } from "@/shared/api";
import { Button } from "@/shared/ui/button";
import { Field, FieldError, FieldLabel } from "@/shared/ui/field";
import { Typography } from "@/shared/ui/typography";

import {
  MEMBERS_DIALOG_LOADING,
  MEMBERS_EMPTY_HINT,
  MEMBERS_REMOVE_LABEL,
  MEMBERS_RETRY_LABEL,
  MEMBERS_USER_UNKNOWN_HINT,
  PROJECT_MEMBERS_ADD_LABEL,
  PROJECT_MEMBERS_LABEL,
  membersRemoveLabel,
} from "../model/create-project-form";
import { PROJECT_ROLE_LABELS } from "../model/project-roles";
import {
  draftFromSelection,
  useProjectMembers,
  type SelectedProjectMember,
} from "../model/use-project-members";
import { ProjectMembersDialog } from "./project-members-dialog";

type ProjectMembersPickerProps = {
  members: WorkspaceMember[];
  value: SelectedProjectMember[] | undefined;
  onChange: (next: SelectedProjectMember[]) => void;
  isLoading?: boolean;
  membersError?: boolean;
  /** Текущий пользователь не определён: создателя нельзя исключить из выбора, выбирать нельзя. */
  isUserUnknown?: boolean;
  /** Повторить загрузку сессии. */
  onRetrySession?: () => void;
  /** Повторить загрузку участников после ошибки. */
  onRetryMembers: () => void;
  /** Сообщение проверки поля `members`. */
  error?: { message?: string };
};

/** Поле «Участники проекта»: выбранные участники, кнопка добавления и диалог выбора. */
function ProjectMembersPicker(props: ProjectMembersPickerProps) {
  const {
    members,
    value,
    onChange,
    isLoading = false,
    membersError,
    isUserUnknown,
    onRetrySession,
    onRetryMembers,
    error,
  } = props;
  const { selected, removeMember, commitMembers } = useProjectMembers({
    value,
    onChange,
  });
  const [isDialogOpen, setDialogOpen] = useState(false);
  const [draft, setDraft] = useState<SelectedProjectMember[]>([]);
  const membersById = useMemo(
    () => new Map(members.map((member) => [member.userId, member])),
    [members],
  );

  function openDialog() {
    setDraft(draftFromSelection(selected));
    setDialogOpen(true);
  }
  function confirmDialog() {
    commitMembers(draft);
    setDialogOpen(false);
  }

  const isMembersError = membersError === true;
  const showLoadingLine = isLoading && !isMembersError;
  const isAddDisabled = isLoading || isUserUnknown === true;

  return (
    <Field aria-labelledby="project-members-label">
      <FieldLabel id="project-members-label" className="text-muted-foreground">
        {PROJECT_MEMBERS_LABEL}
      </FieldLabel>
      {selected.length > 0 && (
        <ul className="flex flex-col gap-1">
          {selected.map((item) => {
            const member = membersById.get(item.userId);
            const name = member?.name ?? item.userId;

            return (
              <li
                key={item.userId}
                className="flex items-center gap-3 rounded-lg border border-border px-3.5 py-2.5"
              >
                <div className="flex min-w-0 flex-1 flex-col">
                  <Typography as="span" className="truncate">
                    {name}
                  </Typography>
                  <Typography
                    as="span"
                    variant="caption"
                    className="truncate text-muted-foreground"
                  >
                    {member?.email ?? ""}
                  </Typography>
                </div>
                <Typography
                  as="span"
                  variant="body-small"
                  className="text-muted-foreground"
                >
                  {PROJECT_ROLE_LABELS[item.role]}
                </Typography>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  onClick={() => removeMember(item.userId)}
                  aria-label={membersRemoveLabel(name)}
                >
                  {MEMBERS_REMOVE_LABEL}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <Button
        type="button"
        variant="outline"
        size="app-field"
        className="w-full justify-start"
        onClick={openDialog}
        disabled={isAddDisabled}
      >
        {PROJECT_MEMBERS_ADD_LABEL}
      </Button>
      {isUserUnknown && (
        <>
          <Typography
            as="p"
            variant="body-small"
            className="text-muted-foreground"
          >
            {MEMBERS_USER_UNKNOWN_HINT}
          </Typography>
          <Button
            type="button"
            variant="link"
            size="sm"
            onClick={onRetrySession}
          >
            {MEMBERS_RETRY_LABEL}
          </Button>
        </>
      )}
      {showLoadingLine && (
        <Typography
          as="p"
          variant="body-small"
          className="text-muted-foreground"
        >
          {MEMBERS_DIALOG_LOADING}
        </Typography>
      )}
      {selected.length === 0 && (
        <Typography
          as="p"
          variant="body-small"
          className="text-muted-foreground"
        >
          {MEMBERS_EMPTY_HINT}
        </Typography>
      )}
      <ProjectMembersDialog
        open={isDialogOpen}
        onOpenChange={setDialogOpen}
        members={members}
        membersLoading={isLoading}
        membersError={isMembersError}
        draft={draft}
        onDraftChange={setDraft}
        onConfirm={confirmDialog}
        onRetryMembers={onRetryMembers}
      />
      <FieldError errors={[error]} />
    </Field>
  );
}

export { ProjectMembersPicker, type ProjectMembersPickerProps };
