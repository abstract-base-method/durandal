import {
  defineTool,
  type ToolExecutionApi,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import type { Schema, Static } from "@earendil-works/pi-schema";

export type ToolContext = Parameters<ToolRegistration["execute"]>[2];

export interface ToolModule<Params extends Schema, Service> {
  readonly name: string;
  readonly description: string;
  readonly parameters: Params;
  readonly execute: (
    args: Static<Params>,
    service: Service,
    context: ToolContext,
    api: ToolExecutionApi,
  ) => Promise<string>;
}

export type ToolExecutor<Params extends Schema, Service> = ToolModule<Params, Service>["execute"];

export function registerTool<Params extends Schema, Service>(
  tool: ToolModule<Params, Service>,
  service: Service,
): ToolRegistration<Params> {
  return defineTool<Params>({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    async execute(
      args: Static<Params>,
      api: ToolExecutionApi,
      context: ToolContext,
    ): Promise<ToolExecutionResult> {
      const text = await tool.execute(args, service, context, api);
      return { output: [{ type: "text", text }] };
    },
  });
}
