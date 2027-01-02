import type { ConversationId, JsonObject, ToolRegistration } from "@earendil-works/pi-durable";
import type { Schema } from "@earendil-works/pi-schema";
import { getTime } from "./clock/get-time.ts";
import { listTimers } from "./clock/list-timers.ts";
import { startTimer } from "./clock/start-timer.ts";
import { stopTimer } from "./clock/stop-timer.ts";
import { SessionTimers } from "./clock/timers.ts";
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
import { todoTool } from "./todo/index.ts";
import { use } from "./use/index.ts";
import type { RunBatch } from "./use/invoke.ts";
import { searchEndpoint } from "./web/config.ts";
import { WebPolicy } from "./web/domains.ts";
import { webGet } from "./web/get/index.ts";
import {
  describeManagedSearch,
  type ManagedSearchLaunch,
  managedEndpoint,
} from "./web/search/container.ts";
import { webSearch } from "./web/search/index.ts";
import { writeContent } from "./write-content/index.ts";
import { writeFile } from "./write-file/index.ts";

export { SessionTimers } from "./clock/timers.ts";
export { traversalDepth } from "./core/directory.ts";
export { agentInstructions, filePaths, type InstructionFile } from "./core/index.ts";
export { checkWritePath, protectedWrite, sensitivePath } from "./core/protected-path.ts";
export type { AgentRequest, Transit } from "./subagent/index.ts";
export { assignTodoAgent, todoDocument } from "./todo/document.ts";
export { plan as todoPlan } from "./todo/plan.ts";
export { validateWebConfig, type WebConfig, webSchema } from "./web/config.ts";
export { WebPolicy } from "./web/domains.ts";
export { cleanSearch } from "./web/search/container.ts";
export type { ManagedSearchLaunch, RunBatch };

export interface ToolCatalog {
  readonly containers?: ContainerRuntime["instances"];
  readonly registrations: readonly ToolRegistration[];
  readonly approvalDetails: ReadonlyMap<string, JsonObject>;
}

export type SearchLaunchObserver = (
  launch: ManagedSearchLaunch,
  conversationId: ConversationId,
) => void | Promise<void>;

interface WebToolOptions {
  web?: WebPolicy;
}

interface ToolOptions extends WebToolOptions {
  timers?: SessionTimers;
  questions?: Questions;
  transit?: Transit;
  onRead?: OnRead;
  diff?: FileDiff;
}

export function createTools({
  timers = new SessionTimers(),
  questions = { prompt: undefined },
  transit,
  onRead,
  diff,
  web = new WebPolicy(),
}: ToolOptions = {}): ToolCatalog {
  const reader = createFileReader(onRead);
  const writer = new SequentialFileWriter(diff);
  const { searxngUrl } = web;
  const endpoint = searxngUrl === undefined ? undefined : searchEndpoint(searxngUrl).href;
  const approvalDetails = new Map<string, JsonObject>();
  if (endpoint !== undefined)
    approvalDetails.set(webSearch.name, {
      endpoint,
      disclosure: "SearXNG receives the query and may send it to its search engines.",
    });
  const registrations = [
    registerTool(readFile, reader),
    registerTool(writeFile, writer),
    registerTool(readContent, reader),
    registerTool(writeContent, writer),
    registerTool(listDirectory, localDirectories),
    registerTool(searchDirectory, localDirectories),
    registerTool(createDirectory, localDirectories),
    registerTool(getTime, undefined),
    registerTool(startTimer, timers),
    registerTool(listTimers, timers),
    registerTool(stopTimer, timers),
    registerTool(questionTool, questions),
    registerTool(subagent, transit),
    registerTool(webGet, web),
    ...(endpoint === undefined
      ? []
      : [
          registerTool(webSearch, {
            policy: web,
            endpoint: async (): Promise<URL> => new URL(endpoint),
          }),
        ]),
  ];
  return { registrations, approvalDetails };
}

interface OptionalTool<Service> {
  parameters: Schema;
  name: string;
  register(service: Service): ToolRegistration;
}

function optionalTool<Params extends Schema, Service>(
  tool: ToolModule<Params, Service>,
): OptionalTool<Service> {
  return {
    name: tool.name,
    parameters: tool.parameters,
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

// The planner is a fixed harness entry point, not a configurable tool.
export const todo = registerTool(todoTool, undefined);

// Configuration must recognize every tool, including those unavailable on this host.
const schemas = new Map<string, object>();
for (const tool of [...createTools().registrations, ...containerTools, webSearch])
  schemas.set(tool.name, tool.parameters);
export const toolNames: ReadonlySet<string> = new Set(schemas.keys());
// Batch review also validates calls to the planner through use.
schemas.set(todo.name, todo.parameters);
export const toolSchemas: ReadonlyMap<string, object> = schemas;

interface DiscoveryOptions extends WebToolOptions {
  enabled(name: string): boolean;
  signal?: AbortSignal;
  onSearchLaunch?: SearchLaunchObserver;
  authorizeTree?: ContainerRuntime["authorizeTree"];
}

export async function discoverTools({
  enabled,
  signal,
  web = new WebPolicy(),
  onSearchLaunch,
  authorizeTree,
}: DiscoveryOptions): Promise<ToolCatalog> {
  const approvalDetails = new Map<string, JsonObject>();
  const localSearch = web.searxngUrl === undefined;
  if (
    !(localSearch && enabled(webSearch.name)) &&
    !containerTools.some(({ name }: OptionalTool<ContainerRuntime>): boolean => enabled(name))
  )
    return { registrations: [], approvalDetails };
  const runtime = await ContainerRuntime.detect(signal);
  if (!runtime) return { registrations: [], approvalDetails };
  if (authorizeTree) runtime.authorizeTree = authorizeTree;
  const registrations = containerTools.map(
    (tool: OptionalTool<ContainerRuntime>): ToolRegistration => tool.register(runtime),
  );
  if (localSearch) {
    const details = describeManagedSearch(runtime);
    approvalDetails.set(webSearch.name, {
      service: details,
      disclosure:
        "Local SearXNG may start or be reused and may send the query to its search engines.",
    });
    registrations.push(
      registerTool(webSearch, {
        policy: web,
        endpoint: (conversationId: ConversationId, signal?: AbortSignal): Promise<URL> =>
          managedEndpoint(runtime, signal, (launch: ManagedSearchLaunch): void | Promise<void> =>
            onSearchLaunch?.(launch, conversationId),
          ),
      }),
    );
  }
  return { registrations, approvalDetails, containers: runtime.instances };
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
    if (tool.name === todo.name || isDiscoveryTool(tool.name))
      throw new Error(`Reserved harness tool name: ${tool.name}`);
    if (tool.callers && !tool.callers.includes("tools")) continue;
    nested.push({ ...tool, callers: ["tools"] });
  }
  return [search, list, use(batch), todo, ...nested];
}
