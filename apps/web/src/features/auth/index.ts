export { OAUTH_PROVIDERS, type OAuthProviderId } from "./config/providers";
export { buildOAuthUrl } from "./lib/oauth";
export { loginHrefWithReturnTo, safeRelativePath } from "./lib/return-path";
export {
  clearSession,
  handleExpiredSession,
  isPrivateQuery,
} from "./model/session/handle-expired-session";
export {
  loginRedirectTarget,
  markLogoutRedirect,
} from "./model/session/logout-redirect";
export { rateLimitedErrorMessage } from "./model/errors/auth-api-errors";
export {
  getCachedSessionOwnerId,
  getSessionVersion,
  hasPendingSessionOperation,
  supersedePendingSessionClear,
} from "./model/session/session-version";
export { storeSessionUser } from "./model/session/store-session-user";
export {
  PROJECT_CREATE_ALLOWED_ROLES,
  canCreateProject,
} from "./model/guards/project-permissions";
export { useEmailVerification } from "./model/email-verification/use-email-verification";
export { useLogout } from "./model/session/use-logout";
export { AuthFlow } from "./ui/auth-flow/auth-flow";
export { AuthGuard, type AuthGuardMode } from "./ui/guards/auth-guard";
export {
  type PermissionGuardProps,
  PermissionGuard,
} from "./ui/guards/permission-guard";
export { AuthProvider, useAuth } from "./ui/provider/auth-provider";
export { EmailVerification } from "./ui/email-verification/email-verification";
export { ForgotPasswordScreen } from "./ui/password-reset/forgot-password-screen";
export { LoginForm } from "./ui/auth-flow/login-form";
export { PasswordResetScreen } from "./ui/password-reset/password-reset-screen";
export { OAuthButtons } from "./ui/oauth/oauth-buttons";
export { RegisterForm } from "./ui/auth-flow/register-form";
