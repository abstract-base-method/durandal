import { resolve, sep } from "node:path";

export const runtimeDirectory = ".durandal";

/** Built-in file tools cannot open or replace the live session database and its sidecars. */
export function checkRuntimePath(path: string): void {
  if (
    resolve(path)
      .split(sep)
      .some((part: string): boolean => part.toLowerCase() === runtimeDirectory)
  )
    throw new Error("Path reserved for Durandal session storage.");
}
