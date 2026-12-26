import { type DiscoveryTool, searchCatalog } from "@earendil-works/pi-codemode/discovery";
import {
  defineTool,
  type ToolExecutionApi,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable";
import { discoveryCatalog } from "@earendil-works/pi-durable/codemode";
import { int, obj, opt, type Static, str } from "@earendil-works/pi-schema";
import type { ToolContext } from "./core/index.ts";

const parameters = obj({
  query: str({ pattern: "\\S" }),
  limit: opt(int({ minimum: 1, maximum: 10, default: 3 })),
});

export const search = defineTool({
  name: "search",
  description:
    "Find tools by keywords or exact name. Returns descriptions and argument schemas for use.",
  callers: ["model"],
  parameters,
  async execute(
    { query, limit = 3 }: Static<typeof parameters>,
    api: ToolExecutionApi,
    ctx: ToolContext,
  ): Promise<ToolExecutionResult> {
    const catalog = discoveryCatalog(await api.agent(ctx));
    const term = query.trim();
    const exact = catalog.tools.find(
      (tool: DiscoveryTool): boolean => tool.name.toLowerCase() === term.toLowerCase(),
    );
    const matches = exact ? [exact] : searchCatalog(catalog, term, limit);
    return { output: [{ type: "text", text: JSON.stringify(matches) }] };
  },
});
