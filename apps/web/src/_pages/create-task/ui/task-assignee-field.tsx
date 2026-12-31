"use client";

import { Button } from "@/shared/ui/button";
import { Typography } from "@/shared/ui/typography";
import { RETRY_LABEL } from "../config/create-task";
import {
  TaskSelectField,
  type TaskSelectFieldProps,
} from "./task-select-field";

export type TaskAssigneeFieldProps = TaskSelectFieldProps & {
  statusText: string | null;
  retryVisible: boolean;
  onRetry: () => void;
};

export function TaskAssigneeField(props: TaskAssigneeFieldProps) {
  const {
    id,
    label,
    options,
    value,
    onValueChange,
    onBlur,
    error,
    disabled,
    statusText,
    retryVisible,
    onRetry,
  } = props;
  return (
    <div className="flex flex-col">
      <TaskSelectField
        id={id}
        label={label}
        options={options}
        value={value}
        onValueChange={onValueChange}
        onBlur={onBlur}
        error={error}
        disabled={disabled}
      />
      {statusText !== null && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Typography
            as="p"
            variant="body-small"
            className="text-muted-foreground"
          >
            {statusText}
          </Typography>
          {retryVisible && (
            <Button
              type="button"
              variant="outline"
              size="app"
              onClick={onRetry}
            >
              {RETRY_LABEL}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
