import { obj, type Static } from "@earendil-works/pi-schema";
import { type ContainerCommand, container, containerTool } from "../core/container/index.ts";

const schema = obj({ container });

export const stopContainer = containerTool({
  name: "stop_container",
  description:
    "Stop one running container by name or ID. Containers launched with removeOnExit are deleted when they stop.",
  parameters: schema,
  build({ container }: Static<typeof schema>): ContainerCommand {
    return { action: "stop", args: [container] };
  },
});
