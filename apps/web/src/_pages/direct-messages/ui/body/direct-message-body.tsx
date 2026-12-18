import type { ReactNode } from "react";

type DirectMessageBodyProps = {
  children: ReactNode;
};

function DirectMessageBody(props: DirectMessageBodyProps) {
  const { children } = props;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 gap-6 px-4 pt-6 pb-8 sm:px-8">
      {children}
    </div>
  );
}

export { DirectMessageBody };
