import type { TaskId } from "@earendil-works/pi-durable";
import { serviceName } from "../../web/search/service-inspect.ts";
import type { ContainerRuntime } from "./runtime.ts";

const fullId = /^[a-f0-9]{64}$/;

export class ContainerInstances {
  private readonly runtime: ContainerRuntime;
  private readonly launched = new Set<string>();
  private readonly pending = new Map<TaskId, (image: string) => void>();

  constructor(runtime: ContainerRuntime) {
    this.runtime = runtime;
  }

  ids(): SetIterator<string> {
    return this.launched.values();
  }

  reset(): void {
    this.launched.clear();
    this.pending.clear();
  }

  private async inspect(
    type: "image" | "container",
    reference: string,
    fields: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const timeout = AbortSignal.timeout(10000);
    const id = this.runtime.identity === "podman" ? "{{.ID}}" : "{{.Id}}";
    return this.runtime.capture(
      { action: "inspect", options: ["--type", type, "--format", id + fields], args: [reference] },
      signal ? AbortSignal.any([signal, timeout]) : timeout,
    );
  }

  async image(reference: string, signal?: AbortSignal): Promise<string | undefined> {
    try {
      const id = await this.inspect("image", reference, "", signal);
      if (fullId.test(id.replace(/^sha256:/, ""))) return id;
    } catch {
      signal?.throwIfAborted();
      // A first launch may need to pull the image.
    }
    return undefined;
  }

  async container(
    reference: string,
    signal?: AbortSignal,
  ): Promise<{ id: string; owned: boolean }> {
    const result = await this.inspect(
      "container",
      reference,
      '\n{{.Name}}\n{{with .Config.Labels}}{{index . "io.durandal.service"}}{{end}}',
      signal,
    );
    const [id, name, service] = result.split("\n");
    if (
      !id ||
      !fullId.test(id) ||
      !name ||
      name.replace(/^\//, "") === serviceName ||
      service === "searxng"
    )
      throw new Error("Permission denied for protected or invalid container.");
    return { id, owned: this.launched.has(id) };
  }

  grantOnLaunch(task: TaskId, grant: (image: string) => void): () => void {
    this.pending.set(task, grant);
    return (): void => {
      this.pending.delete(task);
    };
  }

  async record(task: TaskId, id: string, signal?: AbortSignal): Promise<void> {
    if (!fullId.test(id)) throw new Error("Unexpected container ID from launch.");
    this.launched.add(id);
    const grant = this.pending.get(task);
    if (!grant) return;
    // Bind a first-pull grant to the actual container image, even if the tag moved.
    try {
      const [actual, image] = (await this.inspect("container", id, "\n{{.Image}}", signal)).split(
        "\n",
      );
      if (actual === id && image && fullId.test(image.replace(/^sha256:/, ""))) grant(image);
    } catch {
      signal?.throwIfAborted();
      // An auto-removed container may already be gone. Keep the launch one-time.
    }
  }
}
