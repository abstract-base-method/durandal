import { execFileSync } from "node:child_process";
import { sandboxAssets } from "./sandbox-assets.ts";

execFileSync(
  "bun",
  [
    "build",
    "--compile",
    "--conditions=development",
    sandboxAssets(),
    "--no-compile-autoload-dotenv",
    "--no-compile-autoload-bunfig",
    "src/index.ts",
    ...process.argv.slice(2),
  ],
  { stdio: "inherit" },
);
