import type { Static } from "@earendil-works/pi-schema";
import type { DirectoryReader, ToolContext, ToolModule } from "../core/index.ts";
import { searchSchema } from "./schema.ts";
import { search } from "./search.ts";

export const searchDirectory: ToolModule<typeof searchSchema, DirectoryReader> = {
  name: "search_directory",
  description:
    "Search entry names (files and directories) or file content by regex using ripgrep, with a JavaScript regex fallback. Same traversal and metadata as list_directory. Content results include line numbers and matched lines.",
  parameters: searchSchema,
  async execute(
    args: Static<typeof searchSchema>,
    directories: DirectoryReader,
    { abortSignal }: ToolContext,
  ): Promise<string> {
    return JSON.stringify(await search(directories.open(args), args, abortSignal));
  },
};
