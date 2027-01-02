import { obj } from "@earendil-works/pi-schema";
import { type ContainerRunner, container, containerPath } from "../core/container/index.ts";
import { transferPath } from "../core/container/transfer.ts";
import { parameters, type ToolExecutor } from "../core/index.ts";

const schema = obj({
  container,
  source: containerPath("Absolute file or directory path inside the container."),
  path: parameters.path,
});

const execute: ToolExecutor<typeof schema, ContainerRunner> = (args, runtime, context, api) => {
  const { authorizeTree } = runtime;
  return transferPath(
    args.path,
    "download",
    context.abortSignal,
    (file: string): Promise<string> =>
      runtime.run({ action: "cp", args: [`${args.container}:${args.source}`, file] }, context, api),
    authorizeTree && ((paths: string[]): Promise<void> => authorizeTree(api, context, paths)),
  );
};

export const extractContainerFiles = {
  name: "extract_container_files",
  description:
    "Copy a file or directory tree from a running or stopped container to a host path. Git-ignored host paths and links are unavailable. The parent must exist. Use a new path for a directory. Existing files may be overwritten.",
  parameters: schema,
  execute,
};
