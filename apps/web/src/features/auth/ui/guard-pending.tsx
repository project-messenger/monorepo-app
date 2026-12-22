"use client";

import { cva } from "class-variance-authority";

import { Typography } from "@/shared/ui/typography";

import { LOADING_TEXT } from "../config/guard-messages";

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
      <Typography as="p" role="status">
        {LOADING_TEXT}
      </Typography>
    </div>
  );
}

export { GuardPending };
export type { GuardPendingProps };
