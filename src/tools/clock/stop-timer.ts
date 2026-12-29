import type { Static } from "@earendil-works/pi-schema";
import type { ToolModule } from "../core/index.ts";
import { type SessionTimers, timerParameters } from "./timers.ts";

export const stopTimer: ToolModule<typeof timerParameters, SessionTimers> = {
  name: "stop_timer",
  description: "Stop and remove a named timer in this session, returning elapsed milliseconds.",
  parameters: timerParameters,
  async execute({ name }: Static<typeof timerParameters>, timers: SessionTimers): Promise<string> {
    return JSON.stringify(timers.stop(name.trim()));
  },
};
