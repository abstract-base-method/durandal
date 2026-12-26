import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Both distributions are single files. Neither the worker entry point nor the
// QuickJS binary can be resolved from node_modules at runtime.
export function sandboxAssets(): string {
  const worker = fileURLToPath(import.meta.resolve("@earendil-works/pi-codemode/worker"));
  const script = execFileSync("bun", ["build", "--target=node", worker]).toString("base64");
  const wasm = readFileSync(new URL(import.meta.resolve("quickjs-wasi/quickjs.wasm")), "base64");
  const path = "src/tools/dist/sandbox-assets.js";
  mkdirSync("src/tools/dist", { recursive: true });
  const temp = `${path}.${process.pid}`;
  writeFileSync(
    temp,
    `
    let wasm;
    export function assets() {
      wasm ??= WebAssembly.compile(Buffer.from('${wasm}', 'base64'));
      return { wasm, workerUrl: new URL('data:text/javascript;base64,${script}') };
    }
  `,
  );
  renameSync(temp, path);
  return "--conditions=bundled";
}
