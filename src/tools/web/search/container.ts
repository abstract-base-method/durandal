import { setTimeout } from "node:timers/promises";
import { ContainerRuntime } from "../../core/container/index.ts";
import { deadline } from "../http.ts";
import { inspectManaged, serviceLabel, serviceName } from "./service-inspect.ts";

// Multi-architecture manifest for SearXNG 2026.12.26-34c191342.
export const searchImage =
  "ghcr.io/searxng/searxng@sha256:65fbc80818551d6709ec3e231a4c33fa10fa51102be750fae1cffa0f5d29103b";
export const searchStart = `cat > /etc/searxng/settings.yml <<EOF
use_default_settings: true
server:
  secret_key: "$(head -c 32 /dev/urandom | base64)"
search:
  formats: [html, json]
EOF
exec /usr/local/searxng/entrypoint.sh`;

export interface ManagedSearchLaunch {
  readonly runtime: string;
  readonly image: string;
  readonly name: string;
  readonly containerId: string;
}

type LaunchObserver = (launch: ManagedSearchLaunch) => void | Promise<void>;

function validId(value: string): boolean {
  return /^[a-f0-9]{64}$/.test(value);
}

async function port(runtime: ContainerRuntime, id: string, signal: AbortSignal): Promise<URL> {
  const mapping = await runtime.capture({ action: "port", args: [id, "8080/tcp"] }, signal);
  const match = /^127\.0\.0\.1:(\d{1,5})$/.exec(mapping);
  const parsed = Number(match?.[1]);
  if (!parsed || parsed > 65535)
    throw new Error("Expected a loopback port for Durandal's SearXNG container.");
  return new URL(`http://127.0.0.1:${parsed}/search`);
}

async function verifiedEndpoint(
  runtime: ContainerRuntime,
  id: string,
  signal: AbortSignal,
): Promise<URL> {
  await inspectManaged(runtime, id, searchImage, searchStart, signal);
  return port(runtime, id, signal);
}

async function existingService(
  runtime: ContainerRuntime,
  signal: AbortSignal,
): Promise<string | undefined> {
  signal.throwIfAborted();
  const rows = await runtime.capture(
    {
      action: "ps",
      options: [
        "--no-trunc",
        "--filter",
        `label=${serviceLabel}`,
        "--format",
        "{{.ID}} {{.Names}}",
      ],
    },
    signal,
  );
  const candidates = rows.split("\n").filter((line: string): boolean => {
    return line.trim().split(/\s+/)[1] === serviceName;
  });
  if (candidates.length > 1)
    throw new Error("Multiple SearXNG containers exist; refusing to choose one.");
  const candidate = candidates[0];
  if (candidate) {
    const [id, containerName] = candidate.split(/\s+/);
    if (!id || !validId(id) || containerName !== serviceName)
      throw new Error("A conflicting SearXNG container exists; refusing to use it.");
    return id;
  }
  return undefined;
}

export function describeManagedSearch(runtime: ContainerRuntime): Readonly<Record<string, string>> {
  return {
    runtime: runtime.identity,
    image: searchImage,
    name: serviceName,
    publish: "127.0.0.1::8080/tcp",
    tmpfs: "/etc/searxng:rw,noexec,nosuid,nodev; /var/cache/searxng:rw,noexec,nosuid,nodev",
    entrypoint: "/bin/sh",
    command: `-ec ${searchStart}`,
  };
}

async function waitReady(endpoint: URL, signal: AbortSignal | undefined): Promise<void> {
  const ready = deadline(signal, 30000);
  const health = new URL("/healthz", endpoint);
  while (!ready.aborted) {
    try {
      const response = await fetch(health, { signal: deadline(ready, 1500), redirect: "error" });
      await response.body?.cancel();
      if (response.ok) return;
    } catch {
      signal?.throwIfAborted();
    }
    await setTimeout(250, undefined, { signal: ready });
  }
  signal?.throwIfAborted();
  throw new Error("SearXNG did not become ready. Run durandal clean and retry.");
}

async function launchService(
  runtime: ContainerRuntime,
  signal: AbortSignal,
  onLaunch?: LaunchObserver,
): Promise<string> {
  const output = await runtime.capture(
    {
      action: "run",
      options: [
        "--detach",
        "--rm",
        "--name",
        serviceName,
        "--label",
        serviceLabel,
        "--publish",
        "127.0.0.1::8080/tcp",
        "--tmpfs",
        "/etc/searxng:rw,noexec,nosuid,nodev",
        "--tmpfs",
        "/var/cache/searxng:rw,noexec,nosuid,nodev",
        "--entrypoint",
        "/bin/sh",
      ],
      args: [searchImage, "-ec", searchStart],
    },
    signal,
  );
  if (!validId(output)) throw new Error("SearXNG runtime returned an invalid container ID.");
  await onLaunch?.({
    runtime: runtime.identity,
    image: searchImage,
    name: serviceName,
    containerId: output,
  });
  return output;
}

export async function managedEndpoint(
  runtime: ContainerRuntime,
  signal?: AbortSignal,
  onLaunch?: LaunchObserver,
): Promise<URL> {
  const startup = deadline(signal, 120000);
  const id =
    (await existingService(runtime, deadline(startup, 30_000))) ??
    (await launchService(runtime, startup, onLaunch));
  const endpoint = await verifiedEndpoint(runtime, id, startup);
  await waitReady(endpoint, signal);
  return endpoint;
}

export async function cleanSearch(): Promise<boolean> {
  let stopped = false;
  for await (const runtime of ContainerRuntime.available()) {
    const signal = AbortSignal.timeout(30000);
    const rows = await runtime.capture(
      {
        action: "ps",
        options: [
          "--no-trunc",
          "--filter",
          `label=${serviceLabel}`,
          "--format",
          "{{.ID}} {{.Names}}",
        ],
      },
      signal,
    );
    for (const line of rows.split("\n")) {
      if (!line.trim() || line.trim().split(/\s+/)[1] !== serviceName) continue;
      const [id, containerName] = line.split(/\s+/);
      if (!id || !validId(id) || containerName !== serviceName) continue;
      await inspectManaged(runtime, id, searchImage, searchStart, signal);
      await runtime.capture({ action: "stop", args: [id] }, signal);
      stopped = true;
    }
  }
  return stopped;
}
