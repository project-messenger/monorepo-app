import { ProjectGithubRoute } from "@/_pages/project";

// Страница читает params и searchParams, поэтому её сегмент не может быть мгновенным.
export const instant = false;

export { metadata } from "@/_pages/project";

export default ProjectGithubRoute;
