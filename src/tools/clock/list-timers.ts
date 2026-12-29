import { obj } from "@earendil-works/pi-schema";
import type { ToolExecutor } from "../core/index.ts";
import type { SessionTimers } from "./timers.ts";

const schema = obj({});

const execute: ToolExecutor<typeof schema, Pick<SessionTimers, "list">> = async (_args, timers) =>
  JSON.stringify(timers.list());

export const listTimers = {
  name: "list_timers",
  description: "List this session's running timers with UTC start times and elapsed milliseconds.",
  parameters: schema,
  execute,
};
