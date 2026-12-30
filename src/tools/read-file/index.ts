import { obj } from "@earendil-works/pi-schema";
import { type FileReader, parameters, type ToolExecutor } from "../core/index.ts";

const schema = obj({ path: parameters.path });

const execute: ToolExecutor<typeof schema, FileReader> = ({ path }, reader, ctx, api) =>
  reader.read({ kind: "whole", path }, api.conversationId, ctx.abortSignal);

export const readFile = {
  name: "read_file",
  description:
    "Read a whole UTF-8 text file. For a specific line range use read_content. Git-ignored paths are unavailable.",
  parameters: schema,
  execute,
};
