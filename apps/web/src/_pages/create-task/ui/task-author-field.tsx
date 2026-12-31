import { Field, FieldLabel } from "@/shared/ui/field";
import { Typography } from "@/shared/ui/typography";

import { AUTHOR_LABEL } from "../config/create-task";

export type TaskAuthorFieldProps = {
  authorName: string;
};

export function TaskAuthorField(props: TaskAuthorFieldProps) {
  const { authorName } = props;

  return (
    <Field>
      <FieldLabel className="text-muted-foreground">{AUTHOR_LABEL}</FieldLabel>
      <Typography as="p" variant="body" className="text-foreground">
        {authorName}
      </Typography>
    </Field>
  );
}
