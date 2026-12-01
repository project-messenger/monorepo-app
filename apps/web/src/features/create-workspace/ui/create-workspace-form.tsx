"use client";

import { useForm } from "react-hook-form";

import type { CreateWorkspaceRequest } from "@/shared/api";
import {
  createWorkspaceResolver,
  type CreateWorkspaceData,
  type CreateWorkspaceFormValues,
} from "../model/schemas";
import { CreateWorkspaceActions } from "./create-workspace-actions";
import { WorkspaceFormHeading } from "./workspace-form-heading";
import { WorkspaceNameField } from "./workspace-name-field";
import { WorkspaceOwnerRole } from "./workspace-owner-role";
import { WorkspaceSetupSteps } from "./workspace-setup-steps";

export function CreateWorkspaceForm() {
  const {
    formState: { errors },
    handleSubmit,
    register,
  } = useForm<CreateWorkspaceFormValues, unknown, CreateWorkspaceData>({
    defaultValues: { name: "" },
    mode: "onChange",
    resolver: createWorkspaceResolver,
  });

  function onSubmit(values: CreateWorkspaceRequest) {
    // Подключим создание пространства отдельным шагом.
    void values;
  }

  return (
    <form
      className="mx-auto flex min-h-[calc(100svh-3rem)] w-full max-w-[35rem] flex-col gap-10 py-12"
      onSubmit={handleSubmit(onSubmit)}
    >
      <WorkspaceSetupSteps />
      <WorkspaceFormHeading />
      <WorkspaceNameField error={errors.name} register={register("name")} />
      <WorkspaceOwnerRole />
      <CreateWorkspaceActions isCreateDisabled={!!errors.name} />
    </form>
  );
}
