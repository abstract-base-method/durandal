import { execFileSync } from "node:child_process";

execFileSync(
  "bun",
  [
    "build",
    "--compile",
    "--conditions=development",
    "--no-compile-autoload-dotenv",
    "--no-compile-autoload-bunfig",
    "src/index.ts",
    ...process.argv.slice(2),
  ],
  { stdio: "inherit" },
);
