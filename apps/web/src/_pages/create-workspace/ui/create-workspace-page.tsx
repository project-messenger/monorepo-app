import type { Metadata } from "next";

import { CreateWorkspaceForm } from "@/features/create-workspace";

export const metadata: Metadata = { title: "Создание пространства" };

export function CreateWorkspacePage() {
  return <CreateWorkspaceForm />;
}
