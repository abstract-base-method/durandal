import type { Context } from "@earendil-works/chord/context";
import { contentText, type Message } from "@earendil-works/pi-ai";
import {
  type Conversation,
  type Cursor,
  type EntryRecord,
  type HookApi,
  InboxDoc,
  type InboxItem,
  ResetEntry,
  UserEntry,
} from "@earendil-works/pi-durable";
import { goalEvent } from "./timeline.ts";

export interface IntentSnapshot {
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
  private unavailable = false;
  private pending = 0;

  accepted(): void {
    this.revision += 1;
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
    this.invalidate();
  }
  invalidate(): void {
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
    const newestFirst: string[] = [];
    let totalCharacters = 0;
    let cursor: Cursor | undefined;
    for (let page = 0; page < 8; page += 1) {
      const result = await root.entries({ order: "descending" }, 256, cursor, context);
      for (const entry of result.items) {
        if (entry.conversationId !== root.id) continue;
        if (ResetEntry.is(entry)) {
          return this.snapshotOf(newestFirst, revision);
        }
        const request = userText(entry);
        if (request === undefined) continue;
        totalCharacters += request.length;
        newestFirst.push(request);
        if (newestFirst.length > 128 || totalCharacters > 131_072) return undefined;
      }
      cursor = result.next;
      if (!cursor) return this.snapshotOf(newestFirst, revision);
    }
    return undefined;
  }

  private snapshotOf(newestFirst: string[], revision: number): IntentSnapshot {
    const userRequests = newestFirst.reverse();
    return {
      userRequests,
      isCurrent: (): boolean =>
        !this.unavailable && this.pending === 0 && revision === this.revision,
    };
  }
}
