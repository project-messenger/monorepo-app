import type { Metadata } from "next";

import { CreateTaskRoute } from "@/_pages/create-task";

export const metadata: Metadata = { title: "Новая задача" };

// Страница читает params, поэтому её сегмент не может быть мгновенным.
export const instant = false;

export default CreateTaskRoute;
