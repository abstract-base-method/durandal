import type { JsonValue } from "@earendil-works/chord/json";
import type { ToolLine } from "../chat/line.ts";
import { style } from "./style.ts";
import type { AppendRow } from "./tool-frame.ts";

function quote(value: string): string {
  return /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
}

function commandText(value: JsonValue | undefined): string | undefined {
  if (typeof value === "string") return value;
  if (
    Array.isArray(value) &&
    value.length &&
    value.every((arg: JsonValue): arg is string => typeof arg === "string")
  )
    return value.map(quote).join(" ");
  return undefined;
}

function shellInput({ name, args }: ToolLine): { context: string; command: string } {
  if (!args || typeof args !== "object" || Array.isArray(args))
    return { context: "", command: `${name} ${JSON.stringify(args)}` };
  const { command } = args;
  const input = commandText(command);
  const options: string[] = [];
  for (const [key, value] of Object.entries(args)) {
    if (key === "command" && input !== undefined) continue;
    options.push(`${key}=${typeof value === "string" ? quote(value) : JSON.stringify(value)}`);
  }
  return input === undefined
    ? { context: "", command: [name, ...options].join(" ") }
    : { context: options.join(" "), command: input };
}

export function containerShell(line: ToolLine, append: AppendRow): void {
  const { context, command } = shellInput(line);
  if (context) append(`# ${context}`, style.dim);
  append(`$ ${command.replace(/\r?\n/g, "\n> ")}`, style.accent);

  // The runtime prefixes its output with the exit status. Show it after the transcript.
  const result = line.text.replaceAll("\r\n", "\n").replace(/\n$/, "");
  const status = /^(docker|podman) \w+ exited with code \d+\.(?: Output truncated\.)?(?:\n|$)/.exec(
    result,
  );
  const output = result.slice(status?.[0].length ?? 0);
  const paint = line.status === "error" ? style.warning : style.dim;
  if (output) append(output);
  if (status) append(status[0].trimEnd(), paint);
  else if (!result) append(line.status === "running" ? "…" : "∅", paint);
}
