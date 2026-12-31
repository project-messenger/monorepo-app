"use client";

import { Container } from "@/shared/ui/container";
import { Typography } from "@/shared/ui/typography";

import { ERROR_TEXT } from "../../config/guard-messages";

function PermissionGuardError() {
  return (
    <Container className="py-6 lg:py-8">
      <Typography as="p" role="alert">
        {ERROR_TEXT}
      </Typography>
    </Container>
  );
}

export { PermissionGuardError };
