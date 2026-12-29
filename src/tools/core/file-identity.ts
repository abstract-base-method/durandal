import type { Stats } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { checkRuntimePath } from "./runtime-path.ts";

export interface FileTarget {
  path: string;
  parent: string;
}

interface Inode {
  dev: number;
  ino: number;
}

export interface TextIdentity extends Inode {
  size: number;
  mtimeMs: number;
  mode: number;
  ctimeMs: number;
  uid: number;
  gid: number;
}

export function fileTarget(path: string): FileTarget {
  const absolute = resolve(path);
  checkRuntimePath(absolute);
  return { path: absolute, parent: dirname(absolute) };
}

export function fileIdentity(stat: Stats): TextIdentity {
  return {
    dev: stat.dev,
    ino: stat.ino,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    mode: stat.mode,
    ctimeMs: stat.ctimeMs,
    uid: stat.uid,
    gid: stat.gid,
  };
}

export function sameInode(first: Inode, second: Inode): boolean {
  return first.dev === second.dev && first.ino === second.ino;
}

export function sameIdentity(first: TextIdentity, second: TextIdentity): boolean {
  return (
    sameInode(first, second) &&
    first.size === second.size &&
    first.mtimeMs === second.mtimeMs &&
    first.mode === second.mode &&
    first.ctimeMs === second.ctimeMs &&
    first.uid === second.uid &&
    first.gid === second.gid
  );
}

export async function parentIdentity(target: FileTarget): Promise<Inode> {
  if ((await realpath(target.parent)) !== target.parent)
    throw new Error("File parent changed or contains a symbolic link.");
  const stat = await lstat(target.parent);
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw new Error("Expected a regular parent directory.");
  return { dev: stat.dev, ino: stat.ino };
}

export async function sameParent(target: FileTarget, prior: Inode): Promise<boolean> {
  return sameInode(prior, await parentIdentity(target));
}

export async function existingFile(path: string): Promise<Stats | undefined> {
  try {
    return await lstat(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

export function regularFile(stat: Stats): boolean {
  return stat.isFile() && stat.nlink === 1;
}
