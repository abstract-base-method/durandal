import { obj } from "@earendil-works/pi-schema";
import type { ToolModule } from "../core/index.ts";

const schema = obj({});

export const getTime: ToolModule<typeof schema, undefined> = {
  name: "get_time",
  description: "Get the current date and time in UTC and the host's local time zone.",
  parameters: schema,
  async execute(): Promise<string> {
    const now = new Date();
    return JSON.stringify({
      utc: now.toISOString(),
      local: now.toString(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  },
};
