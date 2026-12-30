import type { Context } from "@earendil-works/chord/context";
import { contentText, type Message } from "@earendil-works/pi-ai";
import {
  AssistantEntry,
  CompactionEntry,
  type Conversation,
  type Cursor,
  defineEntry,
  type EntryRecord,
  type HookApi,
  InboxDoc,
  type InboxItem,
  type InputSubmissionDraft,
  type JsonObject,
  ResetEntry,
  UserEntry,
} from "@earendil-works/pi-durable";
import { goalEvent, messageEvent, toolEvent } from "./timeline.ts";

export const answerEvent = defineEntry<JsonObject>("durandal.answer");
export interface IntentSnapshot {
  readonly transcript: readonly JsonObject[];
  readonly history: readonly JsonObject[];
  readonly userRequests: readonly string[];
  isCurrent(): boolean;
}

function userText(entry: EntryRecord): string | undefined {
  if (
    !UserEntry.is(entry) &&
    !(goalEvent.is(entry) && (entry.data.goal === "start" || entry.data.goal === "steer"))
  )
    return undefined;
  const message = entry.model?.find((item: Message): boolean => item.role === "user");
  return message ? contentText(message.content) : undefined;
}

export class IntentLedger {
  private revision = 0;
  private head: number | undefined;
  private transcript: JsonObject[] = [];
  private history: JsonObject[] = [];
  private root: Conversation | undefined;
  private pendingScan = Promise.resolve();
  private unavailable = false;
  private pending = 0;

  submitted({ entry }: InputSubmissionDraft): void {
    if (!entry) this.revision += 1;
    else if (entry.kind === goalEvent.kind) {
      const { data } = entry;
      if (!data || typeof data !== "object" || Array.isArray(data)) return;
      if (data["goal"] === "start") this.revision += 1;
      if (data["goal"] === "steer") this.admitted();
    }
  }

  queue(): void {
    this.revision += 1;
    this.pending += 1;
  }

  admitted(): void {
    this.pending = Math.max(0, this.pending - 1);
  }

  failedAdmission(): void {
    this.pending = 0;
    this.revision += 1;
    this.unavailable = true;
  }

  reset(): void {
    this.revision += 1;
    this.pending = 0;
    this.unavailable = false;
  }

  async snapshot(
    root: Conversation,
    api: HookApi,
    context: Context,
  ): Promise<IntentSnapshot | undefined> {
    const revision = this.revision;
    if (this.unavailable || this.pending > 0) return undefined;
    const inbox = await api.snapshot(InboxDoc, root.id, context);
    if (
      inbox?.items.some((item: InboxItem): boolean => {
        if (item.mode === "write") {
          const { head } = item.entry;
          return head === "self";
        }
        return !item.entry || item.entry.kind === goalEvent.kind;
      })
    )
      return undefined;
    const scan = this.pendingScan.then((): Promise<void> => this.extend(root, context));
    this.pendingScan = scan.catch((): void => {});
    await scan;
    const transcript = [...this.transcript];
    const userRequests: string[] = [];
    for (const { role, text } of transcript)
      if (role === "user" && typeof text === "string") userRequests.push(text);
    return {
      transcript,
      history: [...this.history],
      userRequests,
      isCurrent: (): boolean =>
        !this.unavailable && this.pending === 0 && revision === this.revision,
    };
  }

  // Fetch only entries added since the previous snapshot. A reset or new
  // conversation discards the index. Compaction never replaces user evidence.
  private async extend(root: Conversation, context: Context): Promise<void> {
    const pending: EntryRecord[] = [];
    let cursor: Cursor | undefined;
    let append = false;
    scan: for (;;) {
      const page = await root.entries({ order: "descending" }, 256, cursor, context);
      for (const entry of page.items) {
        if (entry.conversationId !== root.id) continue;
        if (this.root === root && entry.id === this.head) {
          append = true;
          break scan;
        }
        if (ResetEntry.is(entry)) break scan;
        pending.push(entry);
      }
      cursor = page.next;
      if (!cursor) break;
    }
    if (!append) {
      this.transcript = [];
      this.history = [];
      this.root = root;
      this.head = undefined;
    }
    for (const entry of pending.reverse()) {
      const id = entry.id;
      const text = userText(entry);
      if (text !== undefined) {
        const previous = this.transcript.at(-1);
        this.transcript.push({
          id,
          role: "user",
          text,
          source: goalEvent.is(entry) ? entry.data.goal : "direct",
          ...(previous?.["role"] === "assistant" && { precededBy: previous["id"] ?? null }),
        });
      } else if (answerEvent.is(entry)) this.transcript.push({ id, role: "answer", ...entry.data });
      else if (CompactionEntry.is(entry)) this.transcript.push({ id, role: "compaction" });
      else if (AssistantEntry.is(entry)) {
        for (const item of entry.model ?? [])
          if (item.role === "assistant") {
            const content = contentText(item.content);
            if (content) this.transcript.push({ id, role: "assistant", text: content });
          }
      } else if (messageEvent.is(entry)) this.history.push({ id, ...entry.data });
      else if (toolEvent.is(entry)) {
        const { agent, name, status, text, task, args } = entry.data;
        if (status !== "running")
          this.history.push({ id, role: "local", agent, name, status, task, text, args });
      } else {
        for (const item of entry.model ?? [])
          if (item.role === "toolResult" && item.toolName === "use")
            this.history.push({
              id,
              role: "result",
              text: contentText(item.content),
              status: item.isError ? "error" : "done",
            });
      }
      this.head = id;
    }
    this.history = this.history.slice(-128);
  }
}
