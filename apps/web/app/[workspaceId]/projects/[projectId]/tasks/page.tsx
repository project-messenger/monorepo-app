import type { Metadata } from "next";

import { ProjectTasksRoute } from "@/_pages/project-tasks";

export const metadata: Metadata = { title: "Задачи" };

// Страница читает params, поэтому её сегмент не может быть мгновенным.
export const instant = false;

export default ProjectTasksRoute;
