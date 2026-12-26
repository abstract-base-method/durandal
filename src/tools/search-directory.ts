import {
  defineTool,
  type ToolExecutionApi,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import type { Static } from "@earendil-works/pi-schema";
import { type ToolContext, textResult } from "./execution.ts";
import { searchSchema } from "./search/schema.ts";
import { search } from "./search/search.ts";

export const searchDirectory: ToolRegistration = defineTool({
  name: "search_directory",
  description:
    "Search entry names (files and directories) or file content by regex using ripgrep, with a JavaScript regex fallback. Same traversal and metadata as list_directory. Content results include line numbers and matched lines.",
  parameters: searchSchema,
  async execute(
    args: Static<typeof searchSchema>,
    _api: ToolExecutionApi,
    ctx: ToolContext,
  ): Promise<ToolExecutionResult> {
    return textResult(JSON.stringify(await search(args, ctx.abortSignal)));
  },
});
