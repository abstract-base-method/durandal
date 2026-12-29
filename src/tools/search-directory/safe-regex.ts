import { Worker } from "node:worker_threads";

const MATCH_TIMEOUT_MS = 100;
const workerSource = `
const { parentPort, workerData } = require("node:worker_threads");
const regex = new RegExp(workerData, "u");
parentPort.postMessage("ready");
parentPort.on("message", (text) => parentPort.postMessage(regex.test(text)));
`;

export interface RegexMatcher {
  test(text: string): Promise<boolean>;
  close(): Promise<void>;
}

export async function createRegexMatcher(
  pattern: string,
  signal?: AbortSignal,
): Promise<RegexMatcher> {
  signal?.throwIfAborted();
  const worker = new Worker(workerSource, { eval: true, workerData: pattern });
  let termination: Promise<number> | undefined;
  let failure: Error | undefined;
  const ready = Promise.withResolvers<void>();
  function terminate(): Promise<number> {
    termination ??= worker.terminate();
    return termination;
  }
  const onReady = (value: unknown): void => {
    if (value === "ready") ready.resolve();
    else ready.reject(new Error("Invalid regex worker startup response."));
  };
  worker.once("message", onReady);
  worker.on("error", (error: Error): void => {
    failure = error;
    ready.reject(error);
  });
  const cancelStartup = (): void => ready.reject(signal?.reason);
  signal?.addEventListener("abort", cancelStartup, { once: true });
  const startupTimer = setTimeout(
    (): void => ready.reject(new Error("Regex worker did not start in time.")),
    5_000,
  );
  startupTimer.unref();
  try {
    signal?.throwIfAborted();
    await ready.promise;
  } catch (error) {
    await terminate();
    throw error;
  } finally {
    clearTimeout(startupTimer);
    signal?.removeEventListener("abort", cancelStartup);
  }
  return {
    async test(text: string): Promise<boolean> {
      if (termination) throw new Error("Regex matcher is closed.");
      if (failure) throw failure;
      signal?.throwIfAborted();
      return new Promise<boolean>(
        (
          resolve: (value: boolean | PromiseLike<boolean>) => void,
          reject: (reason?: unknown) => void,
        ): void => {
          const finish = (error?: Error, result?: boolean): void => {
            clearTimeout(timer);
            worker.removeListener("message", onMessage);
            worker.removeListener("error", onError);
            signal?.removeEventListener("abort", onAbort);
            if (error) reject(error);
            else resolve(result ?? false);
          };
          const onMessage = (value: unknown): void => {
            if (typeof value === "boolean") finish(undefined, value);
            else finish(new Error("Invalid regex worker response."));
          };
          const onError = (error: Error): void => finish(error);
          const onAbort = (): void =>
            finish(signal?.reason instanceof Error ? signal.reason : new Error("Aborted."));
          const timer = setTimeout((): void => {
            finish(new Error(`Regex match exceeded ${MATCH_TIMEOUT_MS} ms.`));
          }, MATCH_TIMEOUT_MS);
          worker.once("message", onMessage);
          worker.once("error", onError);
          signal?.addEventListener("abort", onAbort, { once: true });
          try {
            worker.postMessage(text);
          } catch (error) {
            finish(error instanceof Error ? error : new Error(String(error)));
          }
        },
      );
    },
    async close(): Promise<void> {
      await terminate();
    },
  };
}
