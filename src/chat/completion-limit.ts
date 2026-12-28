import type {
  AssistantMessage,
  AssistantMessageEvent,
  ClassifierResult,
} from "@earendil-works/pi-ai";
import type { Models } from "@earendil-works/pi-ai/models";
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { withClientIdentity } from "@earendil-works/pi-ai/utils/identity";

class QueuedStream extends AssistantMessageEventStream {
  private readonly source: Promise<AssistantMessageEventStream>;

  constructor(source: Promise<AssistantMessageEventStream>) {
    super();
    this.source = source;
  }

  override async *[Symbol.asyncIterator](): AsyncGenerator<AssistantMessageEvent, void> {
    yield* await this.source;
  }

  override async result(): Promise<AssistantMessage> {
    return (await this.source).result();
  }
}

// Only provider work holds a slot. A parent waiting for children or user input holds none.
export function limitCompletions(
  models: Models,
  limit: number = 10,
  captureAdmission?: (signal: AbortSignal | undefined) => () => void,
): Models {
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new Error("maxConcurrentCompletions must be a positive integer.");
  let available = limit;
  const queue = new Set<() => void>();

  async function acquire(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    if (available) {
      available--;
      return;
    }
    const pending = Promise.withResolvers<void>();
    const cancel = (): void => {
      if (queue.delete(pending.resolve)) pending.reject(signal?.reason);
    };
    queue.add(pending.resolve);
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      await pending.promise;
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  }
  function release(): void {
    const next = queue.values().next().value;
    if (!next) available++;
    else {
      queue.delete(next);
      next();
    }
  }

  async function start(
    args: Parameters<Models["streamSimple"]>,
  ): Promise<AssistantMessageEventStream> {
    const signal = args[2]?.signal;
    const admit = captureAdmission?.(signal);
    await acquire(signal);
    try {
      signal?.throwIfAborted();
      admit?.();
      const stream = models.streamSimple(...args);
      void stream.result().then(release, release);
      return stream;
    } catch (error) {
      release();
      throw error;
    }
  }
  const wrapped = withClientIdentity(models, {});
  wrapped.streamSimple = (
    ...args: Parameters<Models["streamSimple"]>
  ): AssistantMessageEventStream => new QueuedStream(start(args));
  async function limited<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
    const admit = captureAdmission?.(signal);
    await acquire(signal);
    try {
      signal?.throwIfAborted();
      admit?.();
      return await run();
    } finally {
      release();
    }
  }
  wrapped.completeSimple = (
    ...args: Parameters<Models["completeSimple"]>
  ): Promise<AssistantMessage> =>
    limited(args[2]?.signal, (): Promise<AssistantMessage> => models.completeSimple(...args));
  wrapped.classify = (...args: Parameters<Models["classify"]>): Promise<ClassifierResult> =>
    limited(args[2]?.signal, (): Promise<ClassifierResult> => models.classify(...args));
  wrapped.fetchDeferred = (
    ...args: Parameters<Models["fetchDeferred"]>
  ): Promise<AssistantMessage> =>
    limited(args[2]?.signal, (): Promise<AssistantMessage> => models.fetchDeferred(...args));
  return wrapped;
}
