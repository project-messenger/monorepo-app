import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/shared/lib/utils";
import { ChevronDownIcon } from "lucide-react";

const workspaceSwitcherVariants = cva(
  "flex w-full items-center justify-between gap-2 border-0 text-left text-label-button text-sidebar-foreground transition-colors outline-none focus-visible:ring-3 focus-visible:ring-sidebar-ring/50 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        workspace:
          "h-[50px] rounded-lg bg-sidebar-switcher px-3.5 hover:bg-sidebar-accent active:bg-sidebar-accent/80",
      },
    },
    defaultVariants: {
      variant: "workspace",
    },
  },
);

type WorkspaceSwitcherProps = React.ComponentProps<"button"> &
  VariantProps<typeof workspaceSwitcherVariants>;

function WorkspaceSwitcher(props: WorkspaceSwitcherProps) {
  const { className, variant = "workspace", children, ...rest } = props;

  return (
    <button
      type="button"
      data-slot="workspace-switcher"
      className={cn(workspaceSwitcherVariants({ variant }), className)}
      {...rest}
    >
      <span className="min-w-0 truncate">{children}</span>
      <ChevronDownIcon aria-hidden className="size-4 shrink-0" />
    </button>
  );
}

export { WorkspaceSwitcher, workspaceSwitcherVariants };
