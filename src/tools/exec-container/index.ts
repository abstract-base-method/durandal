import { int, obj, opt, type Static } from "@earendil-works/pi-schema";
import {
  type ContainerCommand,
  command,
  commandArgs,
  container,
  containerTool,
  workdir,
  workdirArgs,
} from "../core/container/index.ts";

const schema = obj({
  container,
  command,
  workdir,
  timeoutSeconds: opt(
    int({
      minimum: 1,
      maximum: 2147483,
      description:
        "Limit the runtime client's wait. The command may continue inside the container.",
    }),
  ),
});

export const execContainer = containerTool({
  name: "exec_container",
  description:
    "Run a command in a running container. Pass shell text for /bin/sh -c or an array of literal arguments. Returns combined stdout, stderr and exit status. Each call starts a new process.",
  parameters: schema,
  build({ container, command, workdir, timeoutSeconds }: Static<typeof schema>): ContainerCommand {
    return {
      action: "exec",
      options: workdirArgs(workdir),
      args: [container, ...commandArgs(command)],
      timeoutSeconds,
    };
  },
});
