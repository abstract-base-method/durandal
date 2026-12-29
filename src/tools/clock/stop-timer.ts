import type { ToolExecutor } from "../core/index.ts";
import { type SessionTimers, timerParameters } from "./timers.ts";

const execute: ToolExecutor<typeof timerParameters, Pick<SessionTimers, "stop">> = async (
  { name },
  timers,
) => JSON.stringify(timers.stop(name.trim()));

export const stopTimer = {
  name: "stop_timer",
  description: "Stop and remove a named timer in this session, returning elapsed milliseconds.",
  parameters: timerParameters,
  execute,
};
