"use client";

import { Button } from "@/shared/ui/button";

interface RevokeInvitationButtonProps {
  email: string;
  onClick: () => void;
}

function RevokeInvitationButton({
  email,
  onClick,
}: RevokeInvitationButtonProps) {
  return (
    <Button
      variant="link-destructive"
      size="sm"
      className="h-auto p-0"
      onClick={onClick}
      aria-label={`Отозвать приглашение для ${email}`}
    >
      Отозвать приглашение
    </Button>
  );
}

export { RevokeInvitationButton, type RevokeInvitationButtonProps };
