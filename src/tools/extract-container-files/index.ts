import { resolve } from "node:path";
import { obj, type Static } from "@earendil-works/pi-schema";
import {
  type ContainerCommand,
  container,
  containerPath,
  containerTool,
} from "../core/container/index.ts";
import { parameters } from "../core/index.ts";

const schema = obj({
  container,
  source: containerPath("Absolute file or directory path inside the container."),
  path: parameters.path,
});

export const extractContainerFiles = containerTool({
  name: "extract_container_files",
  description:
    "Copy a file or directory from a running or stopped container to host path using the runtime's cp. The destination parent must exist. Existing files may be overwritten.",
  parameters: schema,
  build({ container, source, path }: Static<typeof schema>): ContainerCommand {
    return { action: "cp", args: [`${container}:${source}`, resolve(path)] };
  },
});
