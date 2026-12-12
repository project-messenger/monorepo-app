import { CreateProjectRoute } from "@/_pages/create-project";

export { metadata } from "@/_pages/create-project";

// Страница читает params, поэтому её сегмент не может быть мгновенным.
export const instant = false;

export default CreateProjectRoute;
