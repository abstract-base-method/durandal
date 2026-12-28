import type { ToolRegistration } from "@earendil-works/pi-durable";
import type { Schema } from "@earendil-works/pi-schema";
import { copyToContainer } from "./copy-to-container/index.ts";
import { ContainerRuntime } from "./core/container/index.ts";
import {
  createFileReader,
  type FileDiff,
  localDirectories,
  type OnRead,
  registerTool,
  SequentialFileWriter,
  type ToolModule,
} from "./core/index.ts";
import { createDirectory } from "./create-directory/index.ts";
import { execContainer } from "./exec-container/index.ts";
import { extractContainerFiles } from "./extract-container-files/index.ts";
import { launchContainer } from "./launch-container/index.ts";
import { list } from "./list.ts";
import { listContainers } from "./list-containers/index.ts";
import { listDirectory } from "./list-directory/index.ts";
import { type Questions, questionTool } from "./question/index.ts";
import { readContent } from "./read-content/index.ts";
import { readFile } from "./read-file/index.ts";
import { search } from "./search.ts";
import { searchDirectory } from "./search-directory/index.ts";
import { stopContainer } from "./stop-container/index.ts";
import { subagent, type Transit } from "./subagent/index.ts";
import { use } from "./use/index.ts";
import type { RunBatch } from "./use/invoke.ts";
import { writeContent } from "./write-content/index.ts";
import { writeFile } from "./write-file/index.ts";

export { agentInstructions, filePaths, type InstructionFile } from "./core/index.ts";
export type { AgentRequest, Transit } from "./subagent/index.ts";

export function createTools(
  questions: Questions = { prompt: undefined },
  transit?: Transit,
  onRead?: OnRead,
  diff?: FileDiff,
): readonly ToolRegistration[] {
  const reader = createFileReader(onRead);
  const writer = new SequentialFileWriter(diff);
  return [
    registerTool(readFile, reader),
    registerTool(writeFile, writer),
    registerTool(readContent, reader),
    registerTool(writeContent, writer),
    registerTool(listDirectory, localDirectories),
    registerTool(searchDirectory, localDirectories),
    registerTool(createDirectory, localDirectories),
    registerTool(questionTool, questions),
    registerTool(subagent, transit),
  ];
}

interface OptionalTool<Service> {
  name: string;
  register(service: Service): ToolRegistration;
}

function optionalTool<Params extends Schema, Service>(
  tool: ToolModule<Params, Service>,
): OptionalTool<Service> {
  return {
    name: tool.name,
    register: (service: Service): ToolRegistration => registerTool(tool, service),
  };
}

const containerTools = [
  optionalTool(listContainers),
  optionalTool(launchContainer),
  optionalTool(execContainer),
  optionalTool(copyToContainer),
  optionalTool(extractContainerFiles),
  optionalTool(stopContainer),
];

export function isContainerTool(name: string): boolean {
  return containerTools.some((tool: OptionalTool<ContainerRuntime>): boolean => tool.name === name);
}

// Configuration must recognize every tool, including those unavailable on this host.
export const toolNames: ReadonlySet<string> = new Set(
  [...createTools(), ...containerTools].map(({ name }: { name: string }): string => name),
);

export async function discoverTools(
  enabled: (name: string) => boolean,
  signal?: AbortSignal,
): Promise<readonly ToolRegistration[]> {
  if (!containerTools.some(({ name }: OptionalTool<ContainerRuntime>): boolean => enabled(name)))
    return [];
  const runtime = await ContainerRuntime.detect(signal);
  if (!runtime) return [];
  return containerTools.map(
    (tool: OptionalTool<ContainerRuntime>): ToolRegistration => tool.register(runtime),
  );
}

const discoveryNames = new Set([search.name, list.name, "use"]);

export function isDiscoveryTool(name: string): boolean {
  return discoveryNames.has(name);
}

export function withDiscovery(
  tools: readonly ToolRegistration[],
  batch: RunBatch,
): readonly ToolRegistration[] {
  const nested: ToolRegistration[] = [];
  for (const tool of tools) {
    if (isDiscoveryTool(tool.name)) throw new Error(`Reserved discovery tool name: ${tool.name}`);
    if (tool.callers && !tool.callers.includes("tools")) continue;
    nested.push({ ...tool, callers: ["tools"] });
  }
  return [search, list, use(batch), ...nested];
}
