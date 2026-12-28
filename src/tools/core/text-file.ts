import { readText, readTextRange, snapshotText } from "./text-file-read.ts";
import { writeText } from "./text-file-write.ts";

export type { TextIdentity } from "./file-identity.ts";
export { TextFileFormatError } from "./text-file-read.ts";

export const textFile = {
  read: readText,
  readRange: readTextRange,
  snapshot: snapshotText,
  write: writeText,
};
