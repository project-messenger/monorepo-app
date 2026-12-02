"use client";

import { Button } from "@/shared/ui/button";

interface RevokeInvitationButtonProps {
  email: string;
  onClick: () => void;
  disabled?: boolean;
}

function RevokeInvitationButton({
  email,
  onClick,
  disabled,
}: RevokeInvitationButtonProps) {
  return (
    <Button
      variant="link-destructive"
      size="sm"
      className="h-auto p-0"
      onClick={onClick}
      disabled={disabled}
      aria-label={`Отозвать приглашение для ${email}`}
    >
      Отозвать приглашение
    </Button>
  );
}

export { RevokeInvitationButton, type RevokeInvitationButtonProps };
