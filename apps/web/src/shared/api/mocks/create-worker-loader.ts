export function createWorkerLoader(
  startWorker: () => Promise<unknown>,
  configureWorker?: () => void,
) {
  let workerStartPromise: Promise<unknown> | undefined;

  return async function workerLoader() {
    const startPromise = (workerStartPromise ??= startWorker());

    try {
      await startPromise;
    } catch (error) {
      if (workerStartPromise === startPromise) {
        workerStartPromise = undefined;
      }

      throw new Error("Не удалось запустить MSW для этой истории Storybook.", {
        cause: error,
      });
    }

    configureWorker?.();

    return {};
  };
}
