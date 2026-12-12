export function createWorkerLoader(startWorker: () => Promise<unknown>) {
  let workerStartPromise: Promise<unknown> | undefined;

  return async function workerLoader() {
    workerStartPromise ??= startWorker();

    try {
      await workerStartPromise;
    } catch (error) {
      throw new Error("Не удалось запустить MSW для этой истории Storybook.", {
        cause: error,
      });
    }

    return {};
  };
}
