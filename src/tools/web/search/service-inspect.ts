import type { ContainerRuntime } from "../../core/container/index.ts";

export const serviceName = "durandal-searxng";
export const serviceLabel = "io.durandal.service=searxng";

type InspectionRuntime = Pick<ContainerRuntime, "identity" | "capture">;

function json(value: string): unknown {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed;
  } catch {
    return undefined;
  }
}

function emptyArrayOrNull(value: unknown): boolean {
  return value === null || (Array.isArray(value) && value.length === 0);
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function inspectFields(
  runtime: InspectionRuntime,
  target: string,
  type: "container" | "image",
  signal: AbortSignal,
): Promise<string[]> {
  const id = runtime.identity === "podman" ? "{{.ID}}" : "{{.Id}}";
  const fields =
    type === "container"
      ? [
          id,
          "{{.Name}}",
          "{{.Config.Image}}",
          "{{.Image}}",
          "{{.HostConfig.Privileged}}",
          "{{json .Config.Entrypoint}}",
          "{{json .Config.Cmd}}",
          "{{json .Config.Labels}}",
          "{{json .HostConfig.Binds}}",
          "{{json .Mounts}}",
          "{{json .HostConfig.VolumesFrom}}",
          "{{json .HostConfig.NetworkMode}}",
          "{{json .HostConfig.Tmpfs}}",
          "{{json .HostConfig.PortBindings}}",
          "{{json .HostConfig.CapAdd}}",
          "{{json .HostConfig.Devices}}",
          "{{json .HostConfig.SecurityOpt}}",
          "{{json .HostConfig.PidMode}}",
          "{{json .HostConfig.IpcMode}}",
        ].join("\n")
      : [id, "{{json .RepoDigests}}"].join("\n");
  return runtime
    .capture(
      { action: "inspect", options: ["--type", type, "--format", fields], args: [target] },
      signal,
    )
    .then((result: string): string[] => result.split("\n"));
}

function requireArray(value: unknown, expected: readonly string[]): boolean {
  return (
    Array.isArray(value) &&
    value.length === expected.length &&
    value.every((item: unknown, index: number): boolean => item === expected[index])
  );
}

function validTmpfs(value: unknown, podman: boolean): boolean {
  if (!record(value) || Object.keys(value).length !== 2) return false;
  const required = ["rw", "noexec", "nosuid", "nodev"];
  // Podman reports its implicit private propagation and image copy-up defaults.
  const allowed = new Set(podman ? [...required, "rprivate", "tmpcopyup"] : required);
  for (const target of ["/etc/searxng", "/var/cache/searxng"]) {
    const options = value[target];
    if (typeof options !== "string") return false;
    const flags = options.split(",");
    const actual = new Set(flags);
    if (
      actual.size !== flags.length ||
      required.some((flag: string): boolean => !actual.has(flag)) ||
      flags.some((flag: string): boolean => !allowed.has(flag))
    )
      return false;
  }
  return Object.hasOwn(value, "/etc/searxng") && Object.hasOwn(value, "/var/cache/searxng");
}

function validMounts(value: unknown): boolean {
  if (emptyArrayOrNull(value)) return true;
  if (!Array.isArray(value) || value.length !== 2) return false;
  const destinations = new Set<string>();
  for (const mount of value) {
    if (!record(mount) || mount["Type"] !== "tmpfs") return false;
    const destination = mount["Destination"] ?? mount["Target"];
    if (destination !== "/etc/searxng" && destination !== "/var/cache/searxng") return false;
    destinations.add(destination);
  }
  return destinations.size === 2;
}

function requireManaged(condition: boolean, field: string): asserts condition {
  if (!condition)
    throw new Error(
      `A conflicting SearXNG container exists; refusing to use it. Unexpected ${field}.`,
    );
}

export async function inspectManaged(
  runtime: InspectionRuntime,
  id: string,
  image: string,
  command: string,
  signal: AbortSignal,
): Promise<void> {
  const fields = await inspectFields(runtime, id, "container", signal);
  if (fields.length !== 19)
    throw new Error("Could not validate the SearXNG container configuration.");
  const [
    actualId,
    actualName,
    configuredImage,
    imageId,
    privileged,
    entrypointText,
    commandText,
    labelsText,
    bindsText,
    mountsText,
    volumesFromText,
    networkText,
    tmpfsText,
    portsText,
    capAddText,
    devicesText,
    securityText,
    pidMode,
    ipcMode,
  ] = fields;
  const entrypoint = json(entrypointText ?? "");
  const args = json(commandText ?? "");
  const labels = json(labelsText ?? "");
  const binds = json(bindsText ?? "");
  const ports = json(portsText ?? "");
  const capAdd = json(capAddText ?? "");
  const devices = json(devicesText ?? "");
  const security = json(securityText ?? "");
  const tmpfs = json(tmpfsText ?? "");
  const mounts = json(mountsText ?? "");
  const volumesFrom = json(volumesFromText ?? "");
  requireManaged(
    actualId === id &&
      (actualName === `/${serviceName}` || actualName === serviceName) &&
      configuredImage === image,
    "container identity or image reference",
  );
  requireManaged(
    requireArray(entrypoint, ["/bin/sh"]) &&
      requireArray(args, ["-ec", command]) &&
      record(labels) &&
      labels["io.durandal.service"] === "searxng",
    "entrypoint, command, or ownership label",
  );
  requireManaged(
    privileged === "false" &&
      emptyArrayOrNull(capAdd) &&
      emptyArrayOrNull(devices) &&
      emptyArrayOrNull(security),
    "privileges or security options",
  );
  requireManaged(
    emptyArrayOrNull(binds) && validMounts(mounts) && emptyArrayOrNull(volumesFrom),
    "mounts or volumes",
  );
  requireManaged(validTmpfs(tmpfs, runtime.identity === "podman"), "tmpfs mount options");
  requireManaged(
    ['""', '"default"', '"bridge"', '"slirp4netns"', '"pasta"'].includes(networkText ?? "") &&
      ["null", '""', '"private"'].includes(pidMode ?? "") &&
      ["null", '""', '"private"', '"shareable"'].includes(ipcMode ?? ""),
    "network, PID, or IPC mode",
  );
  requireManaged(
    record(ports) && Object.keys(ports).length === 1 && Object.hasOwn(ports, "8080/tcp"),
    "port bindings",
  );
  const portBindings = ports["8080/tcp"];
  if (!Array.isArray(portBindings) || portBindings.length !== 1)
    throw new Error("Invalid SearXNG port binding.");
  const binding = portBindings[0];
  if (
    !record(binding) ||
    binding["HostIp"] !== "127.0.0.1" ||
    typeof binding["HostPort"] !== "string"
  )
    throw new Error("Expected a loopback SearXNG port binding.");
  const imageFields = await inspectFields(runtime, image, "image", signal);
  const repoDigests = json(imageFields[1] ?? "");
  const validImageId = runtime.identity === "podman" ? /^[a-f0-9]{64}$/ : /^sha256:[a-f0-9]{64}$/;
  if (
    imageFields.length !== 2 ||
    !validImageId.test(imageId ?? "") ||
    imageFields[0] !== imageId ||
    !Array.isArray(repoDigests) ||
    !repoDigests.some((value: unknown): boolean => value === image)
  )
    throw new Error("A conflicting SearXNG image exists; refusing to use it.");
}
