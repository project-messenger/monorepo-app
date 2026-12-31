import { ArrowRight, LoaderCircle } from "lucide-react";

import { Button } from "@/shared/ui/button";

type AuthSubmitButtonProps = {
  isPending: boolean;
  label: string;
  pendingLabel: string;
  disabled?: boolean;
};

export function AuthSubmitButton({
  isPending,
  label,
  pendingLabel,
  disabled = false,
}: AuthSubmitButtonProps) {
  return (
    <Button
      type="submit"
      size="auth"
      className="w-full justify-between"
      disabled={isPending || disabled}
    >
      {isPending ? pendingLabel : label}
      {isPending ? (
        <LoaderCircle
          data-icon="inline-end"
          className="animate-spin"
          aria-hidden="true"
        />
      ) : (
        <ArrowRight data-icon="inline-end" aria-hidden="true" />
      )}
    </Button>
  );
}
