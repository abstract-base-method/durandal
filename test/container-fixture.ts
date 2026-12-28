import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { temporaryProject } from "./temporary-project.ts";

type State = "online" | "offline" | "stalled";

// Use real child processes with an isolated PATH. No test can reach a local daemon.
export async function containerFixture(t: TestContext): Promise<{
  install(engine: "docker" | "podman", state?: State): Promise<void>;
  calls(): Promise<unknown[]>;
}> {
  const bin = await temporaryProject(t);
  const log = join(bin, "calls");
  await writeFile(log, "");
  const { PATH } = process.env;
  Object.assign(process.env, { PATH: bin });
  t.after((): void => {
    if (PATH === undefined) Reflect.deleteProperty(process.env, "PATH");
    else Object.assign(process.env, { PATH });
  });

  return {
    async calls(): Promise<unknown[]> {
      const records = await readFile(log, "utf8");
      return records
        .split("\n")
        .filter(Boolean)
        .map((line: string): unknown => JSON.parse(line));
    },
    async install(engine: "docker" | "podman", state: State = "online"): Promise<void> {
      await writeFile(
        join(bin, engine),
        `#!${process.execPath}
import { appendFileSync, copyFileSync, existsSync, mkdirSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
const args = process.argv.slice(2);
const searxng = ${JSON.stringify(join(bin, `${engine}-searxng`))};
appendFileSync(${JSON.stringify(log)}, JSON.stringify(["${engine}", ...args]) + "\\n");
switch (args[0]) {
  case "info":
    console.log("private runtime details");
    if (${state === "stalled"}) await setTimeout(10000);
    if (${state === "offline"}) {
      console.error("${engine} daemon unavailable");
      process.exitCode = 1;
    }
    break;
  case "ps":
    if (args.includes("label=io.durandal.service=searxng")) {
      console.log("feedfeedfeed durandal-searxng-other");
      if (existsSync(searxng)) console.log("012345abcdef durandal-searxng");
    } else console.log("abc123  sandbox  alpine  Up");
    break;
  case "run":
    if (args.includes("durandal-searxng")) {
      writeFileSync(searxng, "", { flag: "wx" });
      console.log("012345abcdef");
    } else console.log("abc123");
    break;
  case "port":
    console.error("runtime warning");
    console.log("127.0.0.1:45678");
    break;
  case "cp": {
    const [source, dest] = args.slice(2);
    const payload = ${JSON.stringify(join(bin, "payload"))};
    if (source.startsWith("/")) copyFileSync(source, payload);
    else if (source.endsWith(":/tree")) {
      mkdirSync(dest);
      writeFileSync(dest + "/secret.key", "secret");
    } else if (source.endsWith(":/link")) symlinkSync(payload, dest);
    else if (source.endsWith(":/failure")) {
      writeFileSync(dest, "partial");
      process.exitCode = 1;
    } else copyFileSync(payload, dest);
    break;
  }
  case "stop":
    if (args.at(-1) === "012345abcdef") unlinkSync(searxng);
    console.log(args.at(-1));
    break;
  case "exec":
    console.log("stdout text");
    console.error("stderr text");
    if (args.at(-1) === "fail") process.exitCode = 27;
    if (args.at(-1) === "large") console.log("x".repeat(200000));
    if (args.at(-1) === "wait") await setTimeout(10000);
    break;
  default: process.exitCode = 2;
}
`,
        { mode: 0o755 },
      );
    },
  };
}
