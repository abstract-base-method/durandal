import { arr, bool, int, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-schema";
import {
  type ContainerCommand,
  command,
  commandArgs,
  container,
  containerTool,
  workdir,
  workdirArgs,
} from "../core/container/index.ts";
import { serviceName } from "../web/search/service-inspect.ts";

const port = int({ minimum: 1, maximum: 65535 });
const schema = obj({
  image: str({
    pattern: "^[a-zA-Z0-9][a-zA-Z0-9._/:@-]*$",
    description: "Image name with optional registry and tag or digest.",
  }),
  name: opt(container),
  command: opt(command),
  workdir,
  ports: opt(arr(obj({ host: port, container: port, protocol: opt(oneOf(["tcp", "udp"])) }))),
  removeOnExit: opt(
    bool({ description: "Automatically delete the container when it stops. Defaults to false." }),
  ),
});

export const launchContainer = containerTool({
  name: "launch_container",
  description:
    "Launch a detached container with stdin open and return its ID. Uses the image default unless command overrides the entrypoint. Use a long-running command for later exec_container calls. Ports publish on 127.0.0.1 (TCP by default).",
  parameters: schema,
  build({
    image,
    name,
    command,
    workdir,
    ports,
    removeOnExit,
  }: Static<typeof schema>): ContainerCommand {
    if (name === serviceName) throw new Error("Container name reserved for managed SearXNG.");
    const options = ["--detach", "--interactive", "--quiet"];
    if (/^(?:sha256:)?[a-f0-9]{64}$/.test(image)) options.push("--pull=never");
    if (name) options.push("--name", name);
    options.push(...workdirArgs(workdir));
    if (removeOnExit) options.push("--rm");
    for (const { host, container, protocol = "tcp" } of ports ?? [])
      options.push("--publish", `127.0.0.1:${host}:${container}/${protocol}`);
    const [entrypoint, ...args] = command === undefined ? [] : commandArgs(command);
    if (entrypoint) options.push("--entrypoint", entrypoint);
    return { action: "run", options, args: [image, ...args] };
  },
});
