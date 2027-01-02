import { resolve, sep } from "node:path";
import { Ignore } from "./ignore.ts";

const sensitiveDirectories = new Set([".ssh", ".aws", "credentials", "secrets"]);
const sensitiveNames = new Set([".env", "secret", "id_rsa", "id_ed25519"]);
const sensitiveExtensions = [".pem", ".key", ".p12", ".pfx"];
const protectedNames = new Set(["agents.md", "skill.md", "durandal.toml", ".gitignore"]);

export function sensitivePath(path: string): boolean {
  const parts = resolve(path).toLowerCase().split(sep);
  return parts.some(
    (name: string): boolean =>
      sensitiveDirectories.has(name) ||
      sensitiveNames.has(name) ||
      (name.startsWith(".env.") && name !== ".env.example") ||
      sensitiveExtensions.some((extension: string): boolean => name.endsWith(extension)),
  );
}

export function protectedWrite(path: string): boolean {
  const parts = resolve(path).toLowerCase().split(sep);
  return parts.includes(".git") || protectedNames.has(parts.at(-1) ?? "");
}

export async function checkWritePath(
  path: string,
  directory: boolean,
  signal?: AbortSignal,
): Promise<void> {
  await Ignore.checkWrite(path, directory, signal);
}
