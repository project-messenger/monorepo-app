import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { LogoLink } from "@/shared/ui/logo-link";
import { AuthGuard } from "@/features/auth";
import { ROUTES } from "@/shared/config";
import { ThemeToggle } from "@/features/theme-toggle";
import { AuthStory, authStoryContent } from "@/widgets/auth-story";

const AUTHENTICATED_RECOVERY_ROUTES = [
  ROUTES.FORGOT_PASSWORD,
  ROUTES.RESET_PASSWORD,
] as const;

type AuthLayoutProps = LayoutProps<"/"> & {
  // Страница-приглашение /invite/[token] рендерит AuthLayout с
  // withGuestGuard={false}: вошедшему пользователю нужно остаться на ней,
  // чтобы принять приглашение, а не уходить в пространство.
  withGuestGuard?: boolean;
};

export function AuthLayout({
  children,
  withGuestGuard = true,
}: AuthLayoutProps) {
  return (
    <div className="grid min-h-svh flex-1 lg:grid-cols-[2fr_3fr]">
      <AuthStory content={authStoryContent} />
      <div className="flex min-w-0 flex-col p-4 sm:p-6">
        <div className="flex items-center justify-between gap-2">
          <LogoLink className="rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring lg:hidden" />
          <Button
            variant="ghost"
            size="sm"
            nativeButton={false}
            render={<Link href="/" />}
          >
            <ArrowLeft data-icon="inline-start" />
            На главную
          </Button>
          <ThemeToggle />
        </div>
        <main className="flex flex-1 items-center justify-center py-6 lg:items-start lg:pb-5">
          <div className="w-full max-w-120">
            {withGuestGuard ? (
              <AuthGuard
                mode="guest"
                allowAuthenticatedOnPaths={AUTHENTICATED_RECOVERY_ROUTES}
              >
                {children}
              </AuthGuard>
            ) : (
              children
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
