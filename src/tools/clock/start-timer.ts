import type { Static } from "@earendil-works/pi-schema";
import type { ToolModule } from "../core/index.ts";
import { type SessionTimers, timerParameters } from "./timers.ts";

export const startTimer: ToolModule<typeof timerParameters, SessionTimers> = {
  name: "start_timer",
  description: "Start a named stopwatch in this session. Running timer names must be unique.",
  parameters: timerParameters,
  async execute({ name }: Static<typeof timerParameters>, timers: SessionTimers): Promise<string> {
    return JSON.stringify(timers.start(name.trim()));
  },
};
