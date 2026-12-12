import { setupWorker } from "msw/browser";
import type { RequestHandler } from "msw";

import { createWorkerLoader } from "../src/shared/api/mocks/create-worker-loader";
import { handlers } from "../src/shared/api/mocks/handlers";

let worker = setupWorker(...handlers);

async function startWorker() {
  try {
    await worker.start({ onUnhandledFrame: "bypass" });
  } catch (error) {
    worker = setupWorker(...handlers);
    throw error;
  }
}

export function createMswLoader(...scenarioHandlers: RequestHandler[]) {
  return createWorkerLoader(startWorker, () => {
    worker.resetHandlers();
    if (scenarioHandlers.length > 0) {
      worker.use(...scenarioHandlers);
    }
  });
}

export const mswLoader = createMswLoader();
