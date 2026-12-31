import type { AuthMode } from "../model/forms/types";

/**
 * OAuth-провайдеры, которые поддерживает бэкенд. Чтобы добавить провайдера,
 * добавьте его сюда и иконку в ui/provider-icons.tsx; бэкенд должен
 * обслуживать `/api/auth/{id}` и `/api/auth/{id}/callback` (см. lib/oauth.ts).
 */
export const OAUTH_PROVIDERS = [
  { id: "google", name: "Google" },
  { id: "github", name: "GitHub" },
] as const;

export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];
export type OAuthProviderId = OAuthProvider["id"];

export const VISIBLE_OAUTH_PROVIDERS = OAUTH_PROVIDERS.filter(
  (provider) => provider.id === "github",
);

export const OAUTH_BUTTON_LABELS: Record<
  AuthMode,
  (provider: string) => string
> = {
  login: (provider) => `Войти через ${provider}`,
  register: (provider) => `Продолжить с ${provider}`,
};
