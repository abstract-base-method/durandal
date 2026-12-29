export const command = import.meta.url.endsWith(".ts") ? "npm run chat --" : "durandal";

export function isCleanCommand(args: string[] = process.argv.slice(2)): boolean {
  if (args[0] !== "clean") return false;
  if (args.length !== 1) throw new Error(`Usage: ${command} clean`);
  return true;
}
