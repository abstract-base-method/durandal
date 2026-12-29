import { obj, type Static } from "@earendil-works/pi-schema";
import { type ContainerRuntime, container, containerPath } from "../core/container/index.ts";
import { transferPath } from "../core/container/transfer.ts";
import {
  parameters,
  type ToolContext,
  type ToolExecutionApi,
  type ToolModule,
} from "../core/index.ts";

const schema = obj({
  container,
  source: containerPath("Absolute file or directory path inside the container."),
  path: parameters.path,
});

export const extractContainerFiles: ToolModule<typeof schema, ContainerRuntime> = {
  name: "extract_container_files",
  description:
    "Copy a file or directory tree from a running or stopped container to a host path. Git-ignored host paths and links are unavailable. The parent must exist. Use a new path for a directory. Existing files may be overwritten.",
  parameters: schema,
  execute(
    { container, source, path }: Static<typeof schema>,
    runtime: ContainerRuntime,
    context: ToolContext,
    api: ToolExecutionApi,
  ): Promise<string> {
    return transferPath(
      path,
      "download",
      context.abortSignal,
      (file: string): Promise<string> =>
        runtime.run({ action: "cp", args: [`${container}:${source}`, file] }, context, api),
    );
  },
};
