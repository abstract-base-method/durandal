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
  path: parameters.path,
  target: containerPath("Absolute destination path inside the container."),
});

export const copyToContainer: ToolModule<typeof schema, ContainerRuntime> = {
  name: "copy_to_container",
  description:
    "Copy one regular host file into a running or stopped container. Git-ignored host paths, directories and links are unavailable. Existing files may be overwritten.",
  parameters: schema,
  execute(
    { container, path, target }: Static<typeof schema>,
    runtime: ContainerRuntime,
    context: ToolContext,
    api: ToolExecutionApi,
  ): Promise<string> {
    return transferFile(
      path,
      "upload",
      context.abortSignal,
      (file: string): Promise<string> =>
        runtime.run({ action: "cp", args: [file, `${container}:${target}`] }, context, api),
    );
  },
};
