import { spawn } from "node:child_process";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import type { ToolContext } from "../tool.ts";
import { ContainerInstances } from "./instances.ts";

const engines = ["docker", "podman"] as const;
type Engine = (typeof engines)[number];

export type ContainerCommand =
  | { action: "ps"; options: string[] }
  | { action: "port"; args: [container: string, port: string] }
  | { action: "inspect"; options: string[]; args: [container: string] }
  | { action: "run"; options: string[]; args: [image: string, ...string[]] }
  | {
      action: "exec";
      options: string[];
      args: [container: string, executable: string, ...string[]];
      timeoutSeconds: number | undefined;
    }
  | { action: "cp"; args: [source: string, destination: string] }
  | { action: "stop"; args: [container: string] };

export type ContainerRunner = Pick<ContainerRuntime, "run" | "authorizeTree">;
export type ContainerInspector = Pick<ContainerRuntime, "identity" | "capture">;

// Only the runtime is ever a host executable. Keep draining both pipes even
// after the harness has reached its output limit.
async function invoke(
  engine: Engine,
  command: ContainerCommand | { action: "info" },
  signal: AbortSignal | undefined,
  output?: ToolExecutionApi["output"],
  diagnostics?: ToolExecutionApi["output"],
): Promise<void> {
  signal?.throwIfAborted();
  const args: string[] = [command.action];
  if ("options" in command) args.push(...command.options);
  // End option parsing before the first positional argument on either runtime.
  if ("args" in command) args.push("--", ...command.args);
  const child = spawn(engine, args, {
    stdio: ["ignore", "pipe", "pipe"],
    signal,
    killSignal: "SIGKILL",
  });
  if (output) child.stdout.setEncoding("utf8").on("data", output);
  else child.stdout.resume();
  if (diagnostics) child.stderr.setEncoding("utf8").on("data", diagnostics);
  else child.stderr.resume();
  await new Promise<void>((resolve: () => void, reject: (error: Error) => void): void => {
    let failure: Error | undefined;
    child.once("error", (error: Error): void => {
      failure = error;
    });
    // Wait for closed pipes, including on cancellation, before releasing the tool API.
    child.once("close", (code: number | null, killed: NodeJS.Signals | null): void => {
      if (failure) reject(failure);
      else if (code === 0) resolve();
      else {
        const status = killed ? `received ${killed}` : `exited with code ${code}`;
        reject(new Error(`${engine} ${command.action} ${status}.`));
      }
    });
  });
}

export class ContainerRuntime {
  readonly instances = new ContainerInstances(this);
  authorizeTree?: (api: ToolExecutionApi, context: ToolContext, paths: string[]) => Promise<void>;
  private readonly engine: Engine;

  private constructor(engine: Engine) {
    this.engine = engine;
  }

  static async detect(signal?: AbortSignal): Promise<ContainerRuntime | undefined> {
    for await (const runtime of ContainerRuntime.available(signal)) return runtime;
    return undefined;
  }

  static async *available(signal?: AbortSignal): AsyncGenerator<ContainerRuntime, void> {
    for (const engine of engines) {
      try {
        const timeout = AbortSignal.timeout(1000);
        const probe = signal ? AbortSignal.any([signal, timeout]) : timeout;
        await invoke(engine, { action: "info" }, probe);
        probe.throwIfAborted();
      } catch {
        // A missing CLI, offline daemon or stalled probe disables this candidate.
        signal?.throwIfAborted();
        continue;
      }
      yield new ContainerRuntime(engine);
    }
  }

  get identity(): string {
    return this.engine;
  }

  // Machine-readable runtime output is separate from image pull progress and warnings.
  async capture(command: ContainerCommand, signal: AbortSignal): Promise<string> {
    let stdout = "";
    await invoke(this.engine, command, signal, (chunk: string): void => {
      if (stdout.length < 8192) stdout += chunk;
    });
    signal.throwIfAborted();
    if (stdout.length >= 8192) throw new Error("Unexpected container runtime output.");
    return stdout.trim();
  }

  async run(
    command: ContainerCommand,
    { abortSignal }: ToolContext,
    api: ToolExecutionApi,
  ): Promise<string> {
    const { action } = command;
    const timeoutSeconds = action === "exec" ? command.timeoutSeconds : undefined;
    const timeout =
      timeoutSeconds === undefined ? undefined : AbortSignal.timeout(timeoutSeconds * 1000);
    const signal =
      timeout && abortSignal ? AbortSignal.any([abortSignal, timeout]) : (timeout ?? abortSignal);
    try {
      let stdout = "";
      const output = (chunk: string): void => {
        if (action === "run" && stdout.length < 8192) stdout += chunk;
        api.output(chunk);
      };
      await invoke(this.engine, command, signal, output, api.output);
      if (action === "run") await this.instances.record(api.taskId, stdout.trim(), signal);
    } catch (error) {
      abortSignal?.throwIfAborted();
      if (timeout?.aborted)
        throw new Error(
          `${this.engine} ${action} timed out after ${timeoutSeconds}s. The command may still be running in the container.`,
        );
      throw error;
    }
    const { text, truncated } = api.retainedOutput();
    const status = `${this.engine} ${action} exited with code 0.${truncated ? " Output truncated." : ""}`;
    return text ? `${status}\n${text}` : status;
  }
}
