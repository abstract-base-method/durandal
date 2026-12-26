import { arr, opt, type Schema, str, union } from "@earendil-works/pi-schema";

export function containerPath(description: string): Schema<string> {
  return str({ pattern: "^/[^\\x00]*$", description });
}

export const container = str({
  pattern: "^[a-zA-Z0-9][a-zA-Z0-9_.-]*$",
  description: "Container name or ID.",
});
export const workdir = opt(containerPath("Absolute working directory inside the container."));
export const command = union([
  str({
    pattern: "^[^\\x00]+$",
    description: "Shell command to run with /bin/sh -c inside the container.",
  }),
  arr(str({ pattern: "^[^\\x00]*$" }), {
    minItems: 1,
    description: "Executable followed by literal arguments, without a shell.",
  }),
]);
