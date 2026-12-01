import { AuthStory, workspaceSetupStoryContent } from "@/widgets/auth-story";

export function CreateWorkspaceLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="grid min-h-svh flex-1 lg:grid-cols-[2fr_3fr]">
      <AuthStory content={workspaceSetupStoryContent} />
      <main className="flex min-w-0 items-center justify-center bg-background px-6 py-6 sm:px-8 lg:px-12">
        {children}
      </main>
    </div>
  );
}
