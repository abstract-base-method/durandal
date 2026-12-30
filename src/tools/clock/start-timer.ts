import type { ToolExecutor } from "../core/index.ts";
import { type SessionTimers, timerParameters } from "./timers.ts";

const execute: ToolExecutor<typeof timerParameters, Pick<SessionTimers, "start">> = async (
  { name },
  timers,
) => JSON.stringify(timers.start(name.trim()));

export const startTimer = {
  name: "start_timer",
  description: "Start a named stopwatch in this session. Running timer names must be unique.",
  parameters: timerParameters,
  execute,
};
