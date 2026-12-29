import { DirectoryResults } from "../core/directory-results.ts";
import { type DirectoryReader, directorySchema, type ToolExecutor } from "../core/index.ts";

const execute: ToolExecutor<typeof directorySchema, DirectoryReader> = async (
  args,
  directories,
  ctx,
) => {
  const directory = directories.open(args);
  const rows = new DirectoryResults();
  for await (const path of directory.entries(ctx.abortSignal))
    rows.append(await directory.describe(path));
  return rows.json();
};

export const listDirectory = {
  name: "list_directory",
  description:
    "List entries including hidden files, excluding Git metadata and Git-ignored paths. Returns relative paths, types, octal permissions and sizes in bytes. Does not follow nested symlinks.",
  parameters: directorySchema,
  execute,
};
