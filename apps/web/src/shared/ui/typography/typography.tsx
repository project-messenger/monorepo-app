import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/shared/lib/utils";

const typographyVariants = cva("", {
  variants: {
    variant: {
      "display-hero":
        "text-display-hero max-sm:text-display-hero-mobile sm:max-lg:text-display-hero-tablet",
      "display-error":
        "text-display-error max-sm:text-display-error-mobile sm:max-lg:text-display-error-tablet",
      "display-auth": "text-display-auth",
      "display-cta": "text-display-cta-mobile lg:text-display-cta",
      "heading-landing": "text-heading-landing-mobile lg:text-heading-landing",
      "heading-steps": "text-heading-steps-mobile lg:text-heading-steps",
      "steps-number": "text-steps-number",
      "subtitle-landing": "text-subtitle-landing",
      "subtitle-hero": "text-subtitle-hero",
      "hero-card-text": "text-hero-card-text",
      "body-landing": "text-body-landing",
      "body-footer": "text-body-footer",
      "heading-auth": "text-heading-auth",
      "heading-page": "text-heading-page",
      "heading-section": "text-heading-section",
      "heading-panel": "text-heading-panel",
      "heading-subsection": "text-heading-subsection",
      "label-button": "text-label-button",
      "label-field": "text-label-field",
      "label-sidebar-section": "text-label-sidebar-section",
      body: "text-body",
      "body-small": "text-body-small",
      caption: "text-caption",
      "caption-small": "text-caption-small",
    },
  },
});

type TypographyVariant = NonNullable<
  VariantProps<typeof typographyVariants>["variant"]
>;

type TypographyTag =
  "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "p" | "span" | "div" | "label";

// h5 и h6 в макете нет: h5 — роль подписи кнопки (15 px), h6 — подписи поля (13 px).
const defaultVariantByTag: Record<TypographyTag, TypographyVariant> = {
  h1: "heading-page",
  h2: "heading-section",
  h3: "heading-panel",
  h4: "heading-subsection",
  h5: "label-button",
  h6: "label-field",
  p: "body",
  span: "body",
  div: "body",
  label: "label-field",
};

type TypographyProps = VariantProps<typeof typographyVariants> &
  (
    | ({ as: "label" } & React.LabelHTMLAttributes<HTMLLabelElement>)
    | ({
        as?: Exclude<TypographyTag, "label">;
      } & React.HTMLAttributes<HTMLElement>)
  );

function Typography(props: TypographyProps) {
  const { as: Tag = "p", variant, className, ...rest } = props;

  const Element = Tag as React.ElementType;

  return (
    <Element
      data-slot="typography"
      className={cn(
        typographyVariants({ variant: variant ?? defaultVariantByTag[Tag] }),
        className,
      )}
      {...rest}
    />
  );
}

export { Typography, typographyVariants };
