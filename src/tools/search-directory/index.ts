import type { DirectoryReader, ToolExecutor } from "../core/index.ts";
import { searchSchema } from "./schema.ts";
import { search } from "./search.ts";

const execute: ToolExecutor<typeof searchSchema, DirectoryReader> = async (
  args,
  directories,
  ctx,
) => search(directories.open(args), args, ctx.abortSignal);

export const searchDirectory = {
  name: "search_directory",
  description:
    "Search entry names (files and directories) or file content by regex using ripgrep, with a JavaScript regex fallback. Same traversal and metadata as list_directory. Content results include line numbers and matched lines.",
  parameters: searchSchema,
  execute,
};
