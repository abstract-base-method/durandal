import type { Static } from "@earendil-works/pi-schema";
import {
  type DirectoryReader,
  directorySchema,
  type ToolContext,
  type ToolModule,
} from "../core/index.ts";

export const listDirectory: ToolModule<typeof directorySchema, DirectoryReader> = {
  name: "list_directory",
  description:
    "List entries including hidden files, excluding Git metadata and Git-ignored paths. Returns relative paths, types, octal permissions and sizes in bytes. Does not follow nested symlinks.",
  parameters: directorySchema,
  async execute(
    args: Static<typeof directorySchema>,
    directories: DirectoryReader,
    { abortSignal }: ToolContext,
  ): Promise<string> {
    const directory = directories.open(args);
    const rows = [];
    for await (const path of directory.entries(abortSignal))
      rows.push(await directory.describe(path));
    return JSON.stringify(rows);
  },
};
