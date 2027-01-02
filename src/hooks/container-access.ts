import type { JsonObject, TaskId } from "@earendil-works/pi-durable";

export interface Containers {
  reset(): void;
  container(reference: string, signal?: AbortSignal): Promise<{ id: string; owned: boolean }>;
  image(reference: string, signal?: AbortSignal): Promise<string | undefined>;
  grantOnLaunch(task: TaskId, grant: (image: string) => void): () => void;
}

type Access = { owned?: boolean } & (
  | { scope?: never; automatic?: boolean; pinned?: JsonObject }
  | { scope: "container" | "transfer"; id: string; pinned: JsonObject; automatic?: never }
  | { scope: "image"; id: string | undefined; pinned?: JsonObject; automatic?: never }
);

export async function containerAccess(
  containers: Containers | undefined,
  name: string,
  { all, image, container, path, source, target }: JsonObject,
  signal?: AbortSignal,
): Promise<Access> {
  if (!containers) return {};
  if (name === "list_containers") return { automatic: all === undefined || all === false };
  if (name === "launch_container" && typeof image === "string") {
    const id = await containers.image(image, signal);
    return { scope: "image", id, ...(id && { pinned: { image: id } }) };
  }
  if (
    typeof container === "string" &&
    ["exec_container", "stop_container", "copy_to_container", "extract_container_files"].includes(
      name,
    )
  ) {
    const { id, owned } = await containers.container(container, signal);
    const pinned = { container: id };
    if (name === "copy_to_container" || name === "extract_container_files") {
      const remote = name === "copy_to_container" ? target : source;
      if (typeof path !== "string" || typeof remote !== "string")
        throw new Error("Invalid container transfer paths.");
      return { owned, scope: "transfer", id: JSON.stringify([id, path, remote]), pinned };
    }
    return { owned, scope: "container", id, pinned };
  }
  return {};
}
