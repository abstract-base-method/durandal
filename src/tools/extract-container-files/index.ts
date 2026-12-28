import { obj, type Static } from "@earendil-works/pi-schema";
import { type ContainerRuntime, container, containerPath } from "../core/container/index.ts";
import { transferFile } from "../core/container/transfer.ts";
import {
  parameters,
  type ToolContext,
  type ToolExecutionApi,
  type ToolModule,
} from "../core/index.ts";

const schema = obj({
  container,
  source: containerPath("Absolute file path inside the container."),
  path: parameters.path,
});

export const extractContainerFiles: ToolModule<typeof schema, ContainerRuntime> = {
  name: "extract_container_files",
  description:
    "Copy one regular file from a running or stopped container to a host file. Git-ignored host paths, directories and links are unavailable. The parent must exist. Existing files may be overwritten.",
  parameters: schema,
  execute(
    { container, source, path }: Static<typeof schema>,
    runtime: ContainerRuntime,
    context: ToolContext,
    api: ToolExecutionApi,
  ): Promise<string> {
    return transferFile(
      path,
      "download",
      context.abortSignal,
      (file: string): Promise<string> =>
        runtime.run({ action: "cp", args: [`${container}:${source}`, file] }, context, api),
    );
  },
};
