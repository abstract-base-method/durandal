import type { TestContext } from "node:test";
import {
  type AssistantMessage,
  contentText,
  fauxAssistantMessage,
  fauxToolCall,
  type Message,
  type ToolResultMessage,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { MemoryStorage } from "@earendil-works/pi-durable";
import type { ChatOptions } from "../src/chat/options.ts";
import type { Chat } from "../src/chat/session.ts";
import { SessionStore } from "../src/chat/session-store.ts";
import { openChat } from "../src/chat.ts";
import { fauxModels } from "./faux-models.ts";

interface ToolFixture {
  chat: Chat;
  request(name: string, args: Parameters<typeof fauxToolCall>[1]): Promise<string>;
  invoke(name: string, args: Parameters<typeof fauxToolCall>[1]): Promise<string>;
}

export function mockPromptTime(t: TestContext): void {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // Keep the harness scheduler running between simulated waits for user input.
  const timer = setInterval((): void => t.mock.timers.tick(1), 1);
  t.after((): void => clearInterval(timer));
}

export async function toolFixture(
  t: TestContext,
  { project, ...options }: ChatOptions & { project?: string } = {},
): Promise<ToolFixture> {
  const { models, faux } = fauxModels();
  const storage = project === undefined ? new MemoryStorage() : new SessionStore("tools", project);
  const chat = await openChat(storage, models, options);
  t.after((): Promise<void> => chat.close());
  const request: ToolFixture["request"] = async (name, args) => {
    let result = "";
    faux.appendResponses([
      fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" }),
      ({ messages }: TranscriptContext): AssistantMessage => {
        const last = messages.findLast(
          (m: Message): m is ToolResultMessage => m.role === "toolResult",
        );
        if (last) result = contentText(last.content);
        return fauxAssistantMessage("ok");
      },
    ]);
    await chat.send("Run test");
    return result;
  };
  const invoke: ToolFixture["invoke"] = (name, args) => request("use", { calls: [{ name, args }] });
  return { chat, request, invoke };
}
