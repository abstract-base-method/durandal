import type { CodemodeSandboxOptions } from "@earendil-works/pi-codemode";

// In development pi-codemode finds its worker and QuickJS on disk. Release
// builds resolve #sandbox-assets to the embedded versions instead.
export function assets(): CodemodeSandboxOptions {
  return {};
}
