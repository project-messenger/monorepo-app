import { AuthStory, workspaceSetupStoryContent } from "@/widgets/auth-story";
import { ThemeToggle } from "@/features/theme-toggle";
import { AuthGuard } from "@/features/auth";

export function CreateWorkspaceLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="grid min-h-svh flex-1 lg:grid-cols-[2fr_3fr]">
      <AuthStory content={workspaceSetupStoryContent} />
      <main className="relative flex min-w-0 items-center justify-center bg-background px-6 py-6 sm:px-8 lg:px-12">
        <div className="absolute top-4 right-4 sm:top-6 sm:right-6">
          <ThemeToggle />
        </div>
        <AuthGuard mode="protected">{children}</AuthGuard>
      </main>
    </div>
  );
}
