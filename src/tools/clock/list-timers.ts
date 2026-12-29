import { obj, type Static } from "@earendil-works/pi-schema";
import type { ToolModule } from "../core/index.ts";
import type { SessionTimers } from "./timers.ts";

const schema = obj({});

export const listTimers: ToolModule<typeof schema, SessionTimers> = {
  name: "list_timers",
  description: "List this session's running timers with UTC start times and elapsed milliseconds.",
  parameters: schema,
  async execute(_args: Static<typeof schema>, timers: SessionTimers): Promise<string> {
    return JSON.stringify(timers.list());
  },
};
