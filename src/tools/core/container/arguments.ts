import type { Static } from "@earendil-works/pi-schema";
import type { command } from "./parameters.ts";

export function workdirArgs(workdir: string | undefined): string[] {
  return workdir === undefined ? [] : ["--workdir", workdir];
}

export function commandArgs(value: Static<typeof command>): [string, ...string[]] {
  if (typeof value === "string") {
    if (!value.trim()) throw new Error("Provide a nonempty shell command.");
    return ["/bin/sh", "-c", value];
  }
  const [executable, ...args] = value;
  if (!executable?.trim()) throw new Error("Provide a nonempty executable.");
  return [executable, ...args];
}
