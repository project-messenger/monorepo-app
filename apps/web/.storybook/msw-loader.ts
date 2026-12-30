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

type MswScenario = RequestHandler | (() => RequestHandler[]);

export function createMswLoader(...scenario: MswScenario[]) {
  return createWorkerLoader(startWorker, () => {
    worker.resetHandlers();
    const scenarioHandlers = scenario.flatMap((item) =>
      typeof item === "function" ? item() : [item],
    );
    if (scenarioHandlers.length > 0) {
      worker.use(...scenarioHandlers);
    }
  });
}

export const mswLoader = createMswLoader();
