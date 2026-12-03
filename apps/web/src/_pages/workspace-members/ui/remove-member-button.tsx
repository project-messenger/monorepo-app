"use client";

import { Button } from "@/shared/ui/button";

type RemoveMemberButtonProps = {
  memberName: string;
  onClick: () => void;
  disabled?: boolean;
};

function RemoveMemberButton(props: RemoveMemberButtonProps) {
  const { memberName, onClick, disabled } = props;

  return (
    <Button
      variant="link-destructive"
      size="sm"
      className="h-auto p-0"
      onClick={onClick}
      disabled={disabled}
      aria-label={`Удалить участника ${memberName}`}
    >
      Удалить
    </Button>
  );
}

export { RemoveMemberButton, type RemoveMemberButtonProps };
