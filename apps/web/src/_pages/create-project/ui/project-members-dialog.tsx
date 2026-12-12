"use client";

import type { WorkspaceMember } from "@/shared/api";
import { Button } from "@/shared/ui/button";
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
  CANCEL_PROJECT_LABEL,
  MEMBERS_DIALOG_CONFIRM_COUNT_LABEL,
  MEMBERS_DIALOG_CONFIRM_LABEL,
  MEMBERS_DIALOG_DESCRIPTION,
  MEMBERS_DIALOG_EMPTY,
  MEMBERS_DIALOG_ERROR,
  MEMBERS_DIALOG_LOADING,
  MEMBERS_DIALOG_TITLE,
  MEMBERS_LIMIT_REACHED_HINT,
  MEMBERS_RETRY_LABEL,
} from "../model/create-project-form";
import { DEFAULT_PROJECT_ROLE } from "../model/project-roles";
import {
  changeSelectedMemberRole,
  isMembersLimitReached,
  toggleMemberInList,
  type SelectedProjectMember,
} from "../model/use-project-members";
import { ProjectMemberOption } from "./project-member-option";

type ProjectMembersDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  members: WorkspaceMember[];
  membersLoading: boolean;
  membersError: boolean;
  draft: SelectedProjectMember[];
  onDraftChange: (next: SelectedProjectMember[]) => void;
  onConfirm: () => void;
  /** Повторить загрузку участников после ошибки. */
  onRetryMembers: () => void;
};

/** Диалог выбора участников проекта: чекбоксы и роль для каждого, по подтверждению список уходит в форму. */
function ProjectMembersDialog(props: ProjectMembersDialogProps) {
  const {
    open,
    onOpenChange,
    members,
    membersLoading,
    membersError,
    draft,
    onDraftChange,
    onConfirm,
    onRetryMembers,
  } = props;
  const selectedById = new Map(draft.map((item) => [item.userId, item]));
  const confirmLabel =
    draft.length > 0
      ? MEMBERS_DIALOG_CONFIRM_COUNT_LABEL(draft.length)
      : MEMBERS_DIALOG_CONFIRM_LABEL;
  const isLoading = membersLoading;
  const isError = !membersLoading && membersError;
  const isEmpty = !isLoading && !isError && members.length === 0;
  const isLimitReached = isMembersLimitReached(draft);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-6 sm:max-w-[32rem]">
        <DialogHeader>
          <DialogTitle>{MEMBERS_DIALOG_TITLE}</DialogTitle>
          <DialogDescription>{MEMBERS_DIALOG_DESCRIPTION}</DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[22rem] flex-col gap-1 overflow-y-auto">
          {members.map((member) => {
            const selectedMember = selectedById.get(member.userId);

            return (
              <ProjectMemberOption
                key={member.userId}
                member={member}
                checked={selectedById.has(member.userId)}
                role={selectedMember?.role ?? DEFAULT_PROJECT_ROLE}
                onToggle={() =>
                  onDraftChange(toggleMemberInList(draft, member))
                }
                onRoleChange={(role) =>
                  onDraftChange(
                    changeSelectedMemberRole(draft, member.userId, role),
                  )
                }
              />
            );
          })}
          {isLoading && (
            <Typography
              as="p"
              variant="body-small"
              className="text-muted-foreground"
            >
              {MEMBERS_DIALOG_LOADING}
            </Typography>
          )}
          {isError && (
            <>
              <Typography
                as="p"
                variant="body-small"
                className="text-destructive"
              >
                {MEMBERS_DIALOG_ERROR}
              </Typography>
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={onRetryMembers}
              >
                {MEMBERS_RETRY_LABEL}
              </Button>
            </>
          )}
          {isLimitReached && (
            <Typography
              as="p"
              variant="body-small"
              className="text-muted-foreground"
            >
              {MEMBERS_LIMIT_REACHED_HINT}
            </Typography>
          )}
          {isEmpty && (
            <Typography
              as="p"
              variant="body-small"
              className="text-muted-foreground"
            >
              {MEMBERS_DIALOG_EMPTY}
            </Typography>
          )}
        </div>
        <DialogFooter>
          <DialogClose render={<Button variant="link" size="default" />}>
            {CANCEL_PROJECT_LABEL}
          </DialogClose>
          <Button type="button" size="app" onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export { ProjectMembersDialog, type ProjectMembersDialogProps };
