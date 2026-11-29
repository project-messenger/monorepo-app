"use client";

import { Button } from "@/shared/ui/button";

interface RemoveMemberButtonProps {
  memberName: string;
  onClick: () => void;
}

function RemoveMemberButton({ memberName, onClick }: RemoveMemberButtonProps) {
  return (
    <Button
      variant="link-destructive"
      size="sm"
      className="h-auto p-0"
      onClick={onClick}
      aria-label={`Удалить участника ${memberName}`}
    >
      Удалить
    </Button>
  );
}

export { RemoveMemberButton, type RemoveMemberButtonProps };
