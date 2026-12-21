"use client";

import { Typography } from "@/shared/ui/typography";

import { LOADING_TEXT } from "../config/guard-messages";

function PermissionGuardPending() {
  return (
    <div className="grid min-h-[16rem] place-items-center">
      <Typography as="p" role="status">
        {LOADING_TEXT}
      </Typography>
    </div>
  );
}

export { PermissionGuardPending };
