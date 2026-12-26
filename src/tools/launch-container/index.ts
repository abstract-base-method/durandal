import { resolve } from "node:path";
import { arr, bool, int, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-schema";
import {
  type ContainerCommand,
  command,
  commandArgs,
  container,
  containerPath,
  containerTool,
  workdir,
  workdirArgs,
} from "../core/container/index.ts";
import { parameters } from "../core/index.ts";

const mount = obj({
  source: parameters.path,
  target: containerPath("Absolute mount point in the container."),
  readOnly: opt(bool({ description: "Defaults to true. Set false to allow writes to the host." })),
});
const port = int({ minimum: 1, maximum: 65535 });
const schema = obj({
  image: str({
    pattern: "^[a-zA-Z0-9][a-zA-Z0-9._/:@-]*$",
    description: "Image name with optional registry and tag or digest.",
  }),
  name: opt(container),
  command: opt(command),
  workdir,
  mounts: opt(arr(mount)),
  ports: opt(arr(obj({ host: port, container: port, protocol: opt(oneOf(["tcp", "udp"])) }))),
  removeOnExit: opt(
    bool({ description: "Automatically delete the container when it stops. Defaults to false." }),
  ),
});

function bindMount({ source, target, readOnly = true }: Static<typeof mount>): string {
  const host = resolve(source);
  // The runtime parses --mount as comma-separated fields even without a shell.
  if (/[,"\r\n]/.test(host) || /[,"\r\n]/.test(target))
    throw new Error("Mount paths cannot contain commas, double quotes or line breaks.");
  return `type=bind,source=${host},target=${target}${readOnly ? ",readonly" : ""}`;
}

export const launchContainer = containerTool({
  name: "launch_container",
  description:
    "Launch a detached container with stdin open and return its ID. Uses the image default unless command overrides the entrypoint. Use a long-running command for later exec_container calls. Optional host bind mounts default to read-only. Ports publish on 127.0.0.1 (TCP by default).",
  parameters: schema,
  build({
    image,
    name,
    command,
    workdir,
    mounts,
    ports,
    removeOnExit,
  }: Static<typeof schema>): ContainerCommand {
    const options = ["--detach", "--interactive", "--quiet"];
    if (name) options.push("--name", name);
    options.push(...workdirArgs(workdir));
    if (removeOnExit) options.push("--rm");
    for (const item of mounts ?? []) options.push("--mount", bindMount(item));
    for (const { host, container, protocol = "tcp" } of ports ?? [])
      options.push("--publish", `127.0.0.1:${host}:${container}/${protocol}`);
    const [entrypoint, ...args] = command === undefined ? [] : commandArgs(command);
    if (entrypoint) options.push("--entrypoint", entrypoint);
    return { action: "run", options, args: [image, ...args] };
  },
});
