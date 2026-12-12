import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/shared/lib/utils";

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-primary/80 active:bg-primary/70",
        outline:
          "border-border bg-background hover:bg-muted hover:text-foreground active:bg-secondary aria-expanded:bg-muted aria-expanded:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "hover:bg-muted hover:text-foreground active:bg-secondary aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 active:bg-destructive/30 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        surface:
          "border-border bg-surface text-surface-foreground hover:bg-muted active:bg-secondary aria-expanded:bg-muted",
        soft: "bg-muted text-foreground hover:bg-secondary active:bg-accent aria-expanded:bg-secondary",
        accent:
          "bg-accent text-accent-foreground hover:bg-accent/80 active:bg-accent/70 aria-expanded:bg-accent",
        "sidebar-accent":
          "bg-sidebar-primary text-sidebar-primary-foreground hover:bg-sidebar-primary/80 focus-visible:border-sidebar-ring focus-visible:ring-sidebar-ring/50 active:bg-accent/70 aria-expanded:bg-accent",
        link: "text-primary underline-offset-4 hover:underline",
        // Текстовая кнопка-действие в списке: «Удалить», «Отозвать приглашение».
        "link-destructive":
          "text-destructive underline-offset-4 hover:text-destructive/80 hover:underline",
      },
      size: {
        default:
          "h-8 gap-1.5 px-2.5 font-medium has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs font-medium in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-9 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        app: "h-10 gap-2 rounded-md px-4 text-label-button",
        "app-lg": "h-11 gap-2 rounded-md px-4 text-label-button",
        // Геометрия поля Input variant="app" (h-12, rounded-md, px-3.5, text-body).
        "app-field": "h-12 gap-2 rounded-md px-3.5 text-body font-normal",
        landing: "h-12 gap-2 rounded-lg px-5 text-label-button",
        "landing-cta":
          "h-12 justify-start gap-2 rounded-lg px-4.5 text-label-button",
        auth: "h-[50px] gap-2 rounded-lg px-5 text-label-button",
        icon: "size-8",
        "icon-xs":
          "size-6 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        "icon-sm":
          "size-7 rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-lg",
        "icon-lg": "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
