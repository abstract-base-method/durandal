import { obj } from "@earendil-works/pi-schema";
import { type ContainerRunner, container, containerPath } from "../core/container/index.ts";
import { transferPath } from "../core/container/transfer.ts";
import { parameters, type ToolExecutor } from "../core/index.ts";

const schema = obj({
  container,
  path: parameters.path,
  target: containerPath("Absolute destination path inside the container."),
});

const execute: ToolExecutor<typeof schema, ContainerRunner> = (args, runtime, context, api) => {
  const { authorizeTree } = runtime;
  return transferPath(
    args.path,
    "upload",
    context.abortSignal,
    (file: string): Promise<string> =>
      runtime.run({ action: "cp", args: [file, `${args.container}:${args.target}`] }, context, api),
    authorizeTree && ((paths: string[]): Promise<void> => authorizeTree(api, context, paths)),
  );
};

export const copyToContainer = {
  name: "copy_to_container",
  description:
    "Copy a regular host file or directory tree into a running or stopped container. Git-ignored host paths and links are unavailable. Existing files may be overwritten.",
  parameters: schema,
  execute,
};
