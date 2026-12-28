import { constants, type Stats } from "node:fs";
import { lstat, open } from "node:fs/promises";
import {
  fileIdentity,
  fileTarget,
  parentIdentity,
  regularFile,
  sameIdentity,
  sameParent,
  type TextIdentity,
} from "./file-identity.ts";
import { selectLines } from "./select-lines.ts";

export const MAX_FILE_BYTES = 1024 * 1024;
const MAX_RANGE_SCAN_BYTES = 16 * 1024 * 1024;
const CHUNK_BYTES = 64 * 1024;

export class TextFileFormatError extends Error {
  constructor() {
    super("Expected a UTF-8 text file.");
  }
}

interface TextSnapshot {
  text: string;
  identity: TextIdentity;
}

interface ReadLimit {
  maxBytes: number;
  message: string;
}

const wholeFile: ReadLimit = {
  maxBytes: MAX_FILE_BYTES,
  message: `File exceeds the ${MAX_FILE_BYTES} byte read limit.`,
};

function decode(bytes: Buffer): string {
  if (bytes.includes(0)) throw new TextFileFormatError();
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new TextFileFormatError();
  }
}

function checkedIdentity(stat: Stats): TextIdentity {
  if (!regularFile(stat)) throw new Error("Expected a singly linked regular file.");
  return fileIdentity(stat);
}

async function readBounded(
  path: string,
  limit: ReadLimit,
  signal?: AbortSignal,
): Promise<TextSnapshot> {
  signal?.throwIfAborted();
  const target = fileTarget(path);
  const parent = await parentIdentity(target);
  const before = checkedIdentity(await lstat(target.path));
  const handle = await open(
    target.path,
    constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    const opened = checkedIdentity(await handle.stat());
    if (!sameIdentity(before, opened)) throw new Error("File changed while opening.");
    if (opened.size > limit.maxBytes) throw new Error(limit.message);
    async function verify(): Promise<void> {
      const descriptor = checkedIdentity(await handle.stat());
      const named = checkedIdentity(await lstat(target.path));
      if (
        !sameIdentity(opened, descriptor) ||
        !sameIdentity(descriptor, named) ||
        !(await sameParent(target, parent))
      )
        throw new Error("File path changed while reading.");
    }
    await verify();
    const chunks: Buffer[] = [];
    const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
    let consumed = 0;
    while (true) {
      signal?.throwIfAborted();
      const remaining = limit.maxBytes - consumed + 1;
      const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, remaining), null);
      if (bytesRead === 0) break;
      consumed += bytesRead;
      if (consumed > limit.maxBytes) throw new Error(limit.message);
      chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    }
    await verify();
    signal?.throwIfAborted();
    return { text: decode(Buffer.concat(chunks, consumed)), identity: opened };
  } finally {
    await handle.close();
  }
}

export async function readText(path: string, signal?: AbortSignal): Promise<string> {
  return (await readBounded(path, wholeFile, signal)).text;
}

export function snapshotText(path: string, signal?: AbortSignal): Promise<TextSnapshot> {
  return readBounded(path, wholeFile, signal);
}

export async function readTextRange(
  path: string,
  startLine: number,
  endLine: number,
  signal?: AbortSignal,
): Promise<string> {
  if (
    !Number.isSafeInteger(startLine) ||
    !Number.isSafeInteger(endLine) ||
    startLine < 1 ||
    endLine < startLine
  )
    throw new RangeError("Expected an inclusive line range starting at 1.");
  const { text } = await readBounded(
    path,
    {
      maxBytes: MAX_RANGE_SCAN_BYTES,
      message: `Range scan exceeds the ${MAX_RANGE_SCAN_BYTES} byte limit.`,
    },
    signal,
  );
  const selected = selectLines(text, { startLine, endLine }).text;
  if (Buffer.byteLength(selected, "utf8") > MAX_FILE_BYTES)
    throw new Error(`Selected range exceeds the ${MAX_FILE_BYTES} byte limit.`);
  return selected;
}
