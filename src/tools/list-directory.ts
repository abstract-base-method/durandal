import {
  defineTool,
  type ToolExecutionApi,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import type { Static } from "@earendil-works/pi-schema";
import { Directory } from "./directory.ts";
import { type ToolContext, textResult } from "./execution.ts";
import { directorySchema } from "./parameters.ts";

export const listDirectory: ToolRegistration = defineTool({
  name: "list_directory",
  description:
    "List entries including hidden files, excluding Git metadata and Git-ignored paths. Returns relative paths, types, octal permissions and sizes in bytes. Does not follow nested symlinks.",
  parameters: directorySchema,
  async execute(
    args: Static<typeof directorySchema>,
    _api: ToolExecutionApi,
    ctx: ToolContext,
  ): Promise<ToolExecutionResult> {
    const directory = new Directory(args);
    const rows = [];
    for await (const path of directory.entries(ctx.abortSignal))
      rows.push(await directory.describe(path));
    return textResult(JSON.stringify(rows));
  },
});
