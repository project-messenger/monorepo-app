"use client";

import type { ReactNode } from "react";

import type { WorkspaceRole } from "@/shared/api";

import { usePermissionGuard } from "../model/use-permission-guard";
import { AccessDenied } from "./access-denied";
import { PermissionGuardError } from "./permission-guard-error";
import { PermissionGuardPending } from "./permission-guard-pending";

type PermissionGuardProps = {
  allowedRoles: readonly WorkspaceRole[];
  children: ReactNode;
};

function PermissionGuard({ allowedRoles, children }: PermissionGuardProps) {
  const state = usePermissionGuard(allowedRoles);

  if (state.kind === "loading") {
    return <PermissionGuardPending />;
  }
  if (state.kind === "error") {
    return <PermissionGuardError />;
  }
  if (state.kind === "denied") {
    return <AccessDenied workspaceId={state.workspaceId} />;
  }
  return children;
}

export { PermissionGuard };
export type { PermissionGuardProps };
