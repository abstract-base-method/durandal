import { type FileReader, rangeSchema, type ToolExecutor } from "../core/index.ts";

const execute: ToolExecutor<typeof rangeSchema, FileReader> = (args, reader, ctx, api) =>
  reader.read({ kind: "range", ...args }, api.conversationId, ctx.abortSignal);

export const readContent = {
  name: "read_content",
  description:
    "Read a 1-based inclusive line range, preserving line endings. Git-ignored paths are unavailable.",
  parameters: rangeSchema,
  execute,
};
