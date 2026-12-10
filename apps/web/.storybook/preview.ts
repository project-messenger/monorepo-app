import type { Preview } from "@storybook/nextjs-vite";
import { setupWorker } from "msw/browser";

import { handlers } from "../src/shared/api/mocks/handlers";

import "../src/_app/styles/globals.css";

const worker = setupWorker(...handlers);
let workerStartPromise: ReturnType<typeof worker.start> | undefined;

const preview: Preview = {
  loaders: [
    async () => {
      workerStartPromise ??= worker.start({ onUnhandledRequest: "bypass" });
      await workerStartPromise;
      return {};
    },
  ],
  parameters: {
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },
  },
};

export default preview;
