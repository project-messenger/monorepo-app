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

  it("shares the worker start across loaders for different stories", async () => {
    const startWorker = vi.fn().mockResolvedValue(undefined);
    const configureFirstStory = vi.fn();
    const configureSecondStory = vi.fn();
    const firstStoryLoader = createWorkerLoader(
      startWorker,
      configureFirstStory,
    );
    const secondStoryLoader = createWorkerLoader(
      startWorker,
      configureSecondStory,
    );

    await firstStoryLoader();
    await secondStoryLoader();

    expect(startWorker).toHaveBeenCalledOnce();
    expect(configureFirstStory).toHaveBeenCalledOnce();
    expect(configureSecondStory).toHaveBeenCalledOnce();
  });

  it("configures the story after the worker has started", async () => {
    let resolveStart: (() => void) | undefined;
    const configureWorker = vi.fn();
    const workerLoader = createWorkerLoader(
      () =>
        new Promise<void>((resolve) => {
          resolveStart = resolve;
        }),
      configureWorker,
    );

    const loading = workerLoader();

    expect(configureWorker).not.toHaveBeenCalled();
    resolveStart?.();
    await loading;

    expect(configureWorker).toHaveBeenCalledOnce();
  });

  it("reports a clear error if the worker fails to start", async () => {
    const workerLoader = createWorkerLoader(() =>
      Promise.reject(new Error("Worker registration failed")),
    );

    await expect(workerLoader()).rejects.toThrow(
      "Не удалось запустить MSW для этой истории Storybook.",
    );
  });

  it("retries starting the worker after a failed attempt", async () => {
    const startWorker = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("Worker registration failed"))
      .mockResolvedValueOnce(undefined);
    const workerLoader = createWorkerLoader(startWorker);

    await expect(workerLoader()).rejects.toThrow(
      "Не удалось запустить MSW для этой истории Storybook.",
    );
    await expect(workerLoader()).resolves.toEqual({});

    expect(startWorker).toHaveBeenCalledTimes(2);
  });
});
