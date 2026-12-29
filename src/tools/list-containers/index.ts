import { bool, obj, opt, type Static } from "@earendil-works/pi-schema";
import type { ContainerRuntime } from "../core/container/index.ts";
import type { ToolContext, ToolExecutionApi, ToolModule } from "../core/index.ts";

const schema = obj({
  all: opt(
    bool({ description: "Include containers launched outside this session. Defaults to false." }),
  ),
  included_stopped: opt(
    bool({
      description: "Also include stopped containers in the selected scope. Defaults to false.",
    }),
  ),
});

export const listContainers: ToolModule<typeof schema, ContainerRuntime> = {
  name: "list_containers",
  description:
    "List running containers launched by this session with IDs, names, images, status and ports. Set all for the entire runtime and included_stopped for all statuses.",
  parameters: schema,
  async execute(
    { all = false, included_stopped = false }: Static<typeof schema>,
    runtime: ContainerRuntime,
    context: ToolContext,
    api: ToolExecutionApi,
  ): Promise<string> {
    const options: string[] = [];
    if (!all) {
      for (const id of runtime.instances.ids()) options.push("--filter", `id=${id}`);
      // An unfiltered ps would disclose containers outside the session.
      if (!options.length) return "No containers launched in this session.";
    }
    if (included_stopped) options.push("--all");
    options.push("--format", "table {{.ID}}\t{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}");
    return runtime.run({ action: "ps", options }, context, api);
  },
};
