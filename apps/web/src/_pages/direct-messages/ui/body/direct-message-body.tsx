import type { ReactNode } from "react";

import { cn } from "@/shared/lib/utils";

type DirectMessageBodyProps = {
  children: ReactNode;
  thread?: ReactNode;
};

function DirectMessageBody(props: DirectMessageBodyProps) {
  const { children, thread } = props;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 gap-6 px-4 pt-6 pb-8 sm:px-8">
      <div
        className={cn(
          "min-h-0 min-w-0 flex-1",
          thread ? "hidden xl:flex" : "flex",
        )}
      >
        {children}
      </div>

      {thread && (
        <div className="flex min-h-0 min-w-0 flex-1 xl:w-94 xl:flex-none">
          {thread}
        </div>
      )}
    </div>
  );
}

export { DirectMessageBody };
