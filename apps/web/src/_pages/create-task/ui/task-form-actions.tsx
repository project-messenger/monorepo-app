import { Button } from "@/shared/ui/button";

import { CANCEL_LABEL, SUBMIT_LABEL } from "../config/create-task";

export type TaskFormActionsProps = {
  isSubmitDisabled: boolean;
  isCancelDisabled: boolean;
  onCancel: () => void;
};

export function TaskFormActions(props: TaskFormActionsProps) {
  const { isSubmitDisabled, isCancelDisabled, onCancel } = props;

  return (
    <div className="mt-auto flex flex-wrap items-center gap-6">
      <Button
        type="submit"
        variant="default"
        size="app"
        className="w-60"
        disabled={isSubmitDisabled}
      >
        {SUBMIT_LABEL}
      </Button>
      <Button
        type="button"
        variant="ghost"
        className="text-muted-foreground"
        disabled={isCancelDisabled}
        onClick={onCancel}
      >
        {CANCEL_LABEL}
      </Button>
    </div>
  );
}
