"use client";

import { cva } from "class-variance-authority";

import { Typography } from "@/shared/ui/typography";

const LOADING_TEXT = "Загрузка…";

const pendingContainerVariants = cva("grid place-items-center", {
  variants: {
    fullHeight: {
      true: "min-h-svh",
    },
  },
  defaultVariants: {
    fullHeight: false,
  },
});

function AuthGuardPending({ fullHeight = false }: { fullHeight?: boolean }) {
  return (
    <div className={pendingContainerVariants({ fullHeight })}>
      <Typography as="p" role="status">
        {LOADING_TEXT}
      </Typography>
    </div>
  );
}

export { AuthGuardPending };
