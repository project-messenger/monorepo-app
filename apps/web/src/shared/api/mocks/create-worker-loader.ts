const workerStartPromises = new WeakMap<
  () => Promise<unknown>,
  Promise<unknown>
>();

function getWorkerStartPromise(startWorker: () => Promise<unknown>) {
  let startPromise = workerStartPromises.get(startWorker);

  if (!startPromise) {
    try {
      startPromise = startWorker();
    } catch (error) {
      startPromise = Promise.reject(error);
    }

    workerStartPromises.set(startWorker, startPromise);

    void startPromise.catch(() => {
      if (workerStartPromises.get(startWorker) === startPromise) {
        workerStartPromises.delete(startWorker);
      }
    });
  }

  return startPromise;
}

export function createWorkerLoader(
  startWorker: () => Promise<unknown>,
  configureWorker?: () => void,
) {
  return async function workerLoader() {
    try {
      await getWorkerStartPromise(startWorker);
    } catch (error) {
      throw new Error("Не удалось запустить MSW для этой истории Storybook.", {
        cause: error,
      });
    }

    configureWorker?.();

    return {};
  };
}
