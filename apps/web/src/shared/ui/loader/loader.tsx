import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/shared/lib/utils";

const DEFAULT_LABEL = "Загрузка";
const LOADER_BOX_CLASSNAME =
  "relative size-[calc(var(--loader-unit)*3)] rotate-45";
const LOADER_SQUARE_CLASSNAME =
  "absolute top-0 left-0 m-[calc(var(--loader-unit)*0.0625)] size-[calc(var(--loader-unit)*0.875)] animate-loader-square motion-reduce:animate-none bg-current";
const SQUARE_DELAYS = [
  "0s",
  "-1.4285714286s",
  "-2.8571428571s",
  "-4.2857142857s",
  "-5.7142857143s",
  "-7.1428571429s",
  "-8.5714285714s",
];

const loaderVariants = cva(
  "flex w-full items-center justify-center text-primary",
  {
    variants: {
      size: {
        xs: "[--loader-unit:0.75rem]",
        sm: "[--loader-unit:1.25rem]",
        md: "[--loader-unit:1.75rem]",
      },
    },
    defaultVariants: {
      size: "sm",
    },
  },
);

type LoaderProps = React.ComponentProps<"div"> &
  VariantProps<typeof loaderVariants> & {
    label?: string;
  };

function Loader({
  className,
  size,
  label = DEFAULT_LABEL,
  ...props
}: LoaderProps) {
  return (
    <div
      role="status"
      aria-label={label}
      data-slot="loader"
      className={cn(loaderVariants({ size }), className)}
      {...props}
    >
      <div aria-hidden="true" className={LOADER_BOX_CLASSNAME}>
        {SQUARE_DELAYS.map((delay) => (
          <span
            key={delay}
            aria-hidden="true"
            data-slot="loader-square"
            className={LOADER_SQUARE_CLASSNAME}
            style={{ animationDelay: delay }}
          />
        ))}
      </div>
    </div>
  );
}

export { Loader };
export type { LoaderProps };
