import type { Schema, Static } from "@earendil-works/pi-schema";
import type { ToolExecutor, ToolModule } from "../tool.ts";
import type { ContainerCommand, ContainerRunner } from "./runtime.ts";

type Definition<Params extends Schema> = Omit<ToolModule<Params, ContainerRunner>, "execute"> & {
  build(args: Static<Params>): ContainerCommand;
};

export function containerTool<Params extends Schema>({
  build,
  ...definition
}: Definition<Params>): ToolModule<Params, ContainerRunner> {
  const execute: ToolExecutor<Params, ContainerRunner> = (args, runtime, context, api) =>
    runtime.run(build(args), context, api);
  return { ...definition, execute };
}
