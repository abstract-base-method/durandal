import { bool, obj, opt } from "@earendil-works/pi-schema";
import { type DirectoryWriter, parameters, type ToolExecutor } from "../core/index.ts";

const schema = obj({ path: parameters.path, recursive: opt(bool()) });

const execute: ToolExecutor<typeof schema, DirectoryWriter> = async (
  { path, recursive = false },
  directories,
) => {
  await directories.create(path, recursive);
  return `Directory ready: ${path}`;
};

export const createDirectory = {
  name: "create_directory",
  description:
    "Create a directory. Set recursive to create missing parents and accept an existing directory.",
  parameters: schema,
  execute,
};
