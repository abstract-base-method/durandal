import { bool, obj, opt, type Static } from "@earendil-works/pi-schema";
import { type DirectoryWriter, parameters, type ToolModule } from "../core/index.ts";

const schema = obj({ path: parameters.path, recursive: opt(bool()) });

export const createDirectory: ToolModule<typeof schema, DirectoryWriter> = {
  name: "create_directory",
  description:
    "Create a directory. Set recursive to create missing parents and accept an existing directory.",
  parameters: schema,
  async execute(
    { path, recursive = false }: Static<typeof schema>,
    directories: DirectoryWriter,
  ): Promise<string> {
    await directories.create(path, recursive);
    return `Directory ready: ${path}`;
  },
};
