"use client";

import { Typography } from "@/shared/ui/typography";
import { Separator } from "@/shared/ui/separator";
import {
  AFTER_CREATE_ADMIN_HINT,
  AFTER_CREATE_ADMIN_LABEL,
  AFTER_CREATE_STEPS,
  AFTER_CREATE_TITLE,
} from "../config/after-create-steps";

function AfterCreatePanel() {
  return (
    <aside className="flex flex-col gap-6 rounded-lg bg-secondary p-6">
      <Typography as="h2" variant="heading-panel">
        {AFTER_CREATE_TITLE}
      </Typography>
      <ol className="flex flex-col gap-6">
        {AFTER_CREATE_STEPS.map((step) => (
          <li key={step.id} className="flex flex-col gap-2">
            <div className="flex items-baseline gap-2">
              <Typography
                as="span"
                variant="body-small"
                className="text-muted-foreground"
              >
                {step.number}
              </Typography>
              <Typography as="h3" variant="heading-subsection">
                {step.title}
              </Typography>
            </div>
            <Typography
              as="p"
              variant="body-small"
              className="text-muted-foreground"
            >
              {step.description}
            </Typography>
          </li>
        ))}
      </ol>
      <Separator className="mt-auto" />
      {/* Имя администратора появится здесь после подключения данных проекта (KAN-74); пока показываем только роль. */}
      <Typography as="p" variant="body-small" className="text-primary">
        {AFTER_CREATE_ADMIN_LABEL}
        <br />
        {AFTER_CREATE_ADMIN_HINT}
      </Typography>
    </aside>
  );
}

export { AfterCreatePanel };
