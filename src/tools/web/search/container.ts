import { setTimeout } from "node:timers/promises";
import { ContainerRuntime } from "../../core/container/index.ts";
import { deadline } from "../http.ts";

const name = "durandal-searxng";
const label = "io.durandal.service=searxng";
const image = "docker.io/searxng/searxng:latest";
// Configure JSON in the disposable container. No host files or query text enter the command.
const start = `cat > /etc/searxng/settings.yml <<EOF
use_default_settings: true
server:
  secret_key: "$(head -c 32 /dev/urandom | base64)"
search:
  formats: [html, json]
EOF
exec /usr/local/searxng/entrypoint.sh`;

async function running(
  runtime: ContainerRuntime,
  signal: AbortSignal,
): Promise<string | undefined> {
  const rows = await runtime.capture(
    {
      action: "ps",
      options: ["--filter", `label=${label}`, "--format", "{{.ID}} {{.Names}}"],
    },
    signal,
  );
  for (const line of rows.split("\n")) {
    const [id, container] = line.split(/\s+/);
    if (id && /^[a-f0-9]{12,64}$/.test(id) && container === name) return id;
  }
  return undefined;
}

async function launch(runtime: ContainerRuntime, signal: AbortSignal): Promise<string> {
  try {
    await runtime.capture(
      {
        action: "run",
        options: [
          "--detach",
          "--rm",
          "--name",
          name,
          "--label",
          label,
          "--publish",
          "127.0.0.1::8080/tcp",
          "--entrypoint",
          "/bin/sh",
        ],
        args: [image, "-ec", start],
      },
      signal,
    );
  } catch (cause) {
    // The runtime reserves the name atomically. A racing harness may have won.
    signal.throwIfAborted();
    for (let attempt = 0; attempt < 5; attempt++) {
      const id = await running(runtime, signal);
      if (id) return id;
      await setTimeout(200, undefined, { signal });
    }
    throw new Error(
      "Could not start Durandal's SearXNG container. Check the runtime, image and container name.",
      { cause },
    );
  }
  const id = await running(runtime, signal);
  if (!id) throw new Error("Durandal's SearXNG container did not start.");
  return id;
}

export async function managedEndpoint(
  runtime: ContainerRuntime,
  signal?: AbortSignal,
): Promise<URL> {
  const startup = deadline(signal, 120000);
  const id = (await running(runtime, startup)) ?? (await launch(runtime, startup));
  const mapping = await runtime.capture({ action: "port", args: [id, "8080/tcp"] }, startup);
  const port = Number(/^127\.0\.0\.1:(\d{1,5})$/.exec(mapping)?.[1]);
  if (!port || port > 65535)
    throw new Error("Expected a loopback port for Durandal's SearXNG container.");
  const endpoint = new URL(`http://127.0.0.1:${port}/search`);
  const health = new URL("/healthz", endpoint);
  const ready = deadline(signal, 30000);
  while (!ready.aborted) {
    try {
      const response = await fetch(health, { signal: deadline(ready, 1500), redirect: "error" });
      await response.body?.cancel();
      if (response.ok) return endpoint;
    } catch {
      // A published port can precede the HTTP listener.
      signal?.throwIfAborted();
    }
    await setTimeout(250, undefined, { signal });
  }
  signal?.throwIfAborted();
  throw new Error("SearXNG did not become ready. Run durandal clean and retry.");
}

export async function cleanSearch(): Promise<boolean> {
  let stopped = false;
  for await (const runtime of ContainerRuntime.available()) {
    const signal = AbortSignal.timeout(30000);
    const id = await running(runtime, signal);
    if (!id) continue;
    await runtime.capture({ action: "stop", args: [id] }, signal);
    stopped = true;
  }
  return stopped;
}
