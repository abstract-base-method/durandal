import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { searchImage, searchStart } from "../src/tools/web/search/container.ts";
import { temporaryProject } from "./temporary-project.ts";

export const sandboxId = "abc123" + "b".repeat(58);

type State =
  | "retagged"
  | "replaced"
  | "missing"
  | "online"
  | "offline"
  | "stalled"
  | "privileged"
  | "shared-tmpfs"
  | "executable-tmpfs";

// Use real child processes with an isolated PATH. No test can reach a local daemon.
export async function containerFixture(t: TestContext): Promise<{
  install(engine: "docker" | "podman", state?: State): Promise<void>;
  calls(includeInspections?: boolean): Promise<unknown[]>;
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
    async calls(includeInspections: boolean = true): Promise<unknown[]> {
      const records = await readFile(log, "utf8");
      return records
        .split("\n")
        .filter(Boolean)
        .map((line: string): unknown => JSON.parse(line))
        .filter(
          (call: unknown): boolean =>
            includeInspections || !Array.isArray(call) || call[1] !== "inspect",
        );
    },
    async install(engine: "docker" | "podman", state: State = "online"): Promise<void> {
      if (state === "privileged" || state === "shared-tmpfs" || state === "executable-tmpfs")
        await writeFile(join(bin, `${engine}-searxng`), "");
      const required =
        state === "executable-tmpfs" ? "rw,exec,nosuid,nodev" : "rw,noexec,nosuid,nodev";
      const propagation = state === "shared-tmpfs" ? "rshared" : "rprivate";
      const tmpfs = engine === "podman" ? `${required},${propagation},tmpcopyup` : required;
      await writeFile(
        join(bin, engine),
        `#!${process.execPath}
import { appendFileSync, cpSync, existsSync, mkdirSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
const args = process.argv.slice(2);
const fullId = "012345abcdef".repeat(5) + "0123";
const sandbox = ${JSON.stringify(sandboxId)};
const isPodman = "${engine}" === "podman";
const imageId = (isPodman ? "" : "sha256:") + "${state === "retagged" ? "c" : "a"}".repeat(64);
const tmpfs = ${JSON.stringify(tmpfs)};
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
      if (existsSync(searxng)) console.log(fullId + " durandal-searxng");
    } else {
      const filtered = args.includes("--filter");
      if (!filtered || args.includes("id=" + sandbox)) console.log("abc123  sandbox  alpine  Up");
      if (args.includes("--all") && (!filtered || args.includes("id=" + "d".repeat(64))))
        console.log("dddddd  other  alpine  Exited");
      if (!filtered) {
        console.log("eeeeee  external  alpine  Up");
        if (args.includes("--all")) console.log("ffffff  archived  alpine  Exited");
      }
    }
    break;
  case "run":
    if (args.includes("durandal-searxng")) {
      writeFileSync(searxng, "", { flag: "wx" });
      console.log(fullId);
    } else console.log(args.includes("other") ? "d".repeat(64) : sandbox);
    break;
  case "port":
    console.error("runtime warning");
    console.log("127.0.0.1:45678");
    break;
  case "inspect":
    const template = args[args.indexOf("--format") + 1];
    if (!template.startsWith(isPodman ? "{{.ID}}" : "{{.Id}}") || template.includes(".HostConfig.Mounts"))
      throw new Error("Unsupported inspect template");
    if (args.includes("image") && !template.includes("RepoDigests")) {
      if (${state === "missing"}) process.exitCode = 1;
      else console.log(imageId);
    } else if (template.endsWith("{{.Image}}")) {
      console.log(sandbox + "\\n" + imageId);
    } else if (template.includes(".Name") && !template.includes("HostConfig")) {
      const ref = args.at(-1);
      const managed = ref === "durandal-searxng" || ref === fullId || ref === fullId.slice(0, 12);
      const id = managed ? fullId : ref === "other" ? "d".repeat(64) : ${state === "replaced"} && ref === "sandbox" ? "e".repeat(64) : sandbox;
      console.log([id, managed ? "/durandal-searxng" : "/sandbox", managed ? "searxng" : ""].join("\\n"));
    } else if (args.includes("image")) {
      console.log([imageId, JSON.stringify([${JSON.stringify(searchImage)}])].join("\\n"));
    } else {
      console.log([
        fullId,
        isPodman ? "durandal-searxng" : "/durandal-searxng",
        ${JSON.stringify(searchImage)},
        imageId,
        ${state === "privileged" ? '"true"' : '"false"'},
        JSON.stringify(["/bin/sh"]),
        JSON.stringify(["-ec", ${JSON.stringify(searchStart)}]),
        JSON.stringify({ "io.durandal.service": "searxng" }),
        JSON.stringify([]),
        JSON.stringify(isPodman ? [] : [{ Type: "tmpfs", Destination: "/etc/searxng" }, { Type: "tmpfs", Destination: "/var/cache/searxng" }]),
        "null",
        JSON.stringify("bridge"),
        JSON.stringify({
          "/etc/searxng": tmpfs,
          "/var/cache/searxng": tmpfs,
        }),
        JSON.stringify({ "8080/tcp": [{ HostIp: "127.0.0.1", HostPort: "45678" }] }),
        JSON.stringify(isPodman ? [] : null),
        JSON.stringify(isPodman ? [] : null),
        JSON.stringify(isPodman ? [] : null),
        JSON.stringify(isPodman ? "private" : null),
        JSON.stringify(isPodman ? "shareable" : "private"),
      ].join("\\n"));
    }
    break;
  case "cp": {
    const [source, dest] = args.slice(2);
    const payload = ${JSON.stringify(join(bin, "payload"))};
    if (source.startsWith("/")) cpSync(source, payload, { recursive: true });
    else if (source.endsWith(":/tree")) {
      mkdirSync(dest);
      writeFileSync(dest + "/secret.key", "secret");
    } else if (source.endsWith(":/link")) symlinkSync(payload, dest);
    else if (source.endsWith(":/failure")) {
      writeFileSync(dest, "partial");
      process.exitCode = 1;
    } else cpSync(payload, dest, { recursive: true });
    break;
  }
  case "stop":
    if (args.at(-1) === fullId) unlinkSync(searxng);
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
