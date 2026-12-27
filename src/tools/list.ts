import {
  defineTool,
  type ToolExecutionApi,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { obj, type Static } from "@earendil-works/pi-schema";
import type { ToolContext } from "./core/index.ts";

const parameters = obj({});

export const list = defineTool({
  name: "list",
  description: "List all available tool names. Use search for signatures.",
  callers: ["model"],
  parameters,
  async execute(
    _args: Static<typeof parameters>,
    api: ToolExecutionApi,
    ctx: ToolContext,
  ): Promise<ToolExecutionResult> {
    const { callable } = await api.agent(ctx);
    const names = callable.map((tool: ToolRegistration): string => tool.name).sort();
    return { output: [{ type: "text", text: JSON.stringify(names) }] };
  },
});
