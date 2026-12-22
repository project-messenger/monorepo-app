import { GithubSetupRoute } from "@/_pages/github-setup";

// Страница читает installation_id из query и проверяет сессию.
export const instant = false;

export { metadata } from "@/_pages/github-setup";

export default GithubSetupRoute;
