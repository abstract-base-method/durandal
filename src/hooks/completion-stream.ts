import type { AssistantMessage, AssistantMessageEvent } from "@earendil-works/pi-ai";
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import type { ChatHooks } from "./handlers.ts";

type CompletionHook = NonNullable<ChatHooks["preCompletion"]>;

// Pi's afterResponse runs before tool dispatch and persistence, but after streaming.
// Transform cloned snapshots too, so edits never touch the provider's growing buffer.
export class CompletionStream extends AssistantMessageEventStream {
  private readonly source: AssistantMessageEventStream;
  private readonly transform: CompletionHook;

  constructor(source: AssistantMessageEventStream, transform: CompletionHook) {
    super();
    this.source = source;
    this.transform = transform;
  }

  override async *[Symbol.asyncIterator](): AsyncGenerator<AssistantMessageEvent, void> {
    for await (const event of this.source) {
      if (event.type === "done" || event.type === "error") continue;
      const snapshot = structuredClone(event);
      await this.transform(snapshot.partial, "partial", snapshot);
      // Raw deltas no longer describe the edited snapshot. Have Durable diff it in full.
      yield { type: "start" as const, partial: snapshot.partial };
    }
  }

  override result(): Promise<AssistantMessage> {
    return this.source.result();
  }
}
