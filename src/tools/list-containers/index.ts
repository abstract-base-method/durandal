import { bool, obj, opt, type Static } from "@earendil-works/pi-schema";
import { type ContainerCommand, containerTool } from "../core/container/index.ts";

const schema = obj({ all: opt(bool({ description: "Include stopped containers." })) });

export const listContainers = containerTool({
  name: "list_containers",
  description:
    "List running containers with IDs, names, images, status and ports. Uses the first available runtime (Docker, then Podman) for this session.",
  parameters: schema,
  build({ all }: Static<typeof schema>): ContainerCommand {
    const format = "table {{.ID}}\t{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}";
    return { action: "ps", options: [...(all ? ["--all"] : []), "--format", format] };
  },
});
