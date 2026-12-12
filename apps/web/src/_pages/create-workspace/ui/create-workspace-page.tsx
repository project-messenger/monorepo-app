import type { Metadata } from "next";

import { CreateWorkspaceForm } from "./create-workspace-form";

export const metadata: Metadata = { title: "Создание пространства" };

export function CreateWorkspacePage() {
  return <CreateWorkspaceForm />;
}
