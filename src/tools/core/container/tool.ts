import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import type { Schema, Static } from "@earendil-works/pi-schema";
import type { ToolContext, ToolModule } from "../tool.ts";
import type { ContainerCommand, ContainerRuntime } from "./runtime.ts";

type Definition<Params extends Schema> = Omit<ToolModule<Params, ContainerRuntime>, "execute"> & {
  build(args: Static<Params>): ContainerCommand;
};

export function containerTool<Params extends Schema>({
  build,
  ...definition
}: Definition<Params>): ToolModule<Params, ContainerRuntime> {
  return {
    ...definition,
    execute(
      args: Static<Params>,
      runtime: ContainerRuntime,
      context: ToolContext,
      api: ToolExecutionApi,
    ): Promise<string> {
      return runtime.run(build(args), context, api);
    },
  };
}
