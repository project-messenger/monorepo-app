import { setupWorker } from "msw/browser";

import { createWorkerLoader } from "../src/shared/api/mocks/create-worker-loader";
import { handlers } from "../src/shared/api/mocks/handlers";

const worker = setupWorker(...handlers);

export const mswLoader = createWorkerLoader(() =>
  worker.start({ onUnhandledFrame: "bypass" }),
);
