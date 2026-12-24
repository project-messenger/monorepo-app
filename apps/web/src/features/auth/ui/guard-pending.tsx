"use client";

import { cva } from "class-variance-authority";

import { Loader } from "@/shared/ui/loader";

const guardPendingVariants = cva("grid place-items-center", {
  variants: {
    minHeight: {
      none: "",
      compact: "min-h-64",
      full: "min-h-svh",
    },
  },
  defaultVariants: {
    minHeight: "none",
  },
});

type GuardPendingProps = {
  minHeight?: "none" | "compact" | "full";
};

function GuardPending({ minHeight = "none" }: GuardPendingProps) {
  return (
    <div className={guardPendingVariants({ minHeight })}>
      <Loader />
    </div>
  );
}

export { GuardPending };
export type { GuardPendingProps };
