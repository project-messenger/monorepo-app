"use client";

import { Suspense } from "react";

import { OverviewContent } from "./overview-content";

// useOverview читает query для returnTo: runtime-параметры URL остаются внутри Suspense.
function OverviewPage() {
  return (
    <Suspense fallback={null}>
      <OverviewContent />
    </Suspense>
  );
}

export { OverviewPage };
