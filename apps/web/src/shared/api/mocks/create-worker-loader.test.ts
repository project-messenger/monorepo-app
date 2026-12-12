import { describe, expect, it, vi } from "vitest";

import { createWorkerLoader } from "./create-worker-loader";

describe("createWorkerLoader", () => {
  it("starts the worker once and waits for it in each call", async () => {
    let resolveStart: (() => void) | undefined;
    const startWorker = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveStart = resolve;
        }),
    );
    const workerLoader = createWorkerLoader(startWorker);
    let firstLoaderFinished = false;
    let secondLoaderFinished = false;

    const firstCall = workerLoader().then(() => {
      firstLoaderFinished = true;
    });
    const secondCall = workerLoader().then(() => {
      secondLoaderFinished = true;
    });

    expect(startWorker).toHaveBeenCalledOnce();
    expect(firstLoaderFinished).toBe(false);
    expect(secondLoaderFinished).toBe(false);

    resolveStart?.();
    await Promise.all([firstCall, secondCall]);

    expect(firstLoaderFinished).toBe(true);
    expect(secondLoaderFinished).toBe(true);
  });

  it("reports a clear error if the worker fails to start", async () => {
    const workerLoader = createWorkerLoader(() =>
      Promise.reject(new Error("Worker registration failed")),
    );

    await expect(workerLoader()).rejects.toThrow(
      "Не удалось запустить MSW для этой истории Storybook.",
    );
  });
});
