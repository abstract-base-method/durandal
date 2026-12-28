import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  type Stats,
} from "node:fs";
import { dirname } from "node:path";

interface Inode {
  dev: number;
  ino: number;
}

export interface SessionFileGuard {
  check(): void;
}

function sameInode(first: Inode, second: Inode): boolean {
  return first.dev === second.dev && first.ino === second.ino;
}

function owned(stat: Stats): boolean {
  return typeof process.getuid !== "function" || stat.uid === process.getuid();
}

function missing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function exists(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EEXIST";
}

function inspect(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch (error) {
    if (missing(error)) return undefined;
    throw error;
  }
}

function privateDirectory(path: string, create: boolean): Inode | undefined {
  let created = false;
  if (create) {
    try {
      mkdirSync(path, { mode: 0o700 });
      created = true;
    } catch (error) {
      if (!exists(error)) throw error;
    }
  }
  const before = inspect(path);
  if (!before) return undefined;
  const invalid = new Error(`Session directory must be an owned, private 0700 directory: ${path}`);
  if (!before.isDirectory() || !owned(before) || realpathSync(path) !== path) throw invalid;
  const descriptor = openSync(
    path,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    const opened = fstatSync(descriptor);
    if (!opened.isDirectory() || !owned(opened) || !sameInode(before, opened)) throw invalid;
    if (created) fchmodSync(descriptor, 0o700);
    const named = lstatSync(path);
    if (
      !named.isDirectory() ||
      !owned(named) ||
      !sameInode(opened, named) ||
      (named.mode & 0o7777) !== 0o700 ||
      realpathSync(path) !== path
    )
      throw invalid;
    return { dev: named.dev, ino: named.ino };
  } finally {
    closeSync(descriptor);
  }
}

function regularOwnedFile(stat: Stats): boolean {
  return stat.isFile() && stat.nlink === 1 && owned(stat);
}

function privateFile(path: string, migrate: boolean): Inode | undefined {
  const before = inspect(path);
  if (!before) return undefined;
  const invalid = new Error(
    `Session database must be an owned regular file with one link: ${path}`,
  );
  if (!regularOwnedFile(before)) throw invalid;
  const mode = before.mode & 0o7777;
  // Closing a raw descriptor for an open SQLite file can release its POSIX locks.
  // Inspect compliant files by name and use a descriptor only to migrate legacy files.
  if (mode === 0o600) return { dev: before.dev, ino: before.ino };
  if (!migrate || mode !== 0o644) throw new Error(`Session database must have mode 0600: ${path}`);
  let descriptor: number | undefined;
  try {
    descriptor = openSync(
      path,
      constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0),
    );
    const opened = fstatSync(descriptor);
    if (!regularOwnedFile(opened) || !sameInode(opened, before)) throw invalid;
    const openedMode = opened.mode & 0o7777;
    if (openedMode === 0o644) fchmodSync(descriptor, 0o600);
    else if (openedMode !== 0o600)
      throw new Error(`Session database changed during mode migration: ${path}`);
    const named = lstatSync(path);
    if (!regularOwnedFile(named) || !sameInode(opened, named) || (named.mode & 0o7777) !== 0o600)
      throw invalid;
    return { dev: named.dev, ino: named.ino };
  } catch (error) {
    // A concurrent SQLite connection may remove a WAL or journal on close.
    if (missing(error)) return undefined;
    throw error;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function createDatabase(path: string): void {
  try {
    const descriptor = openSync(
      path,
      constants.O_CREAT | constants.O_EXCL | constants.O_RDWR | (constants.O_NOFOLLOW ?? 0),
      0o600,
    );
    try {
      fchmodSync(descriptor, 0o600);
    } finally {
      closeSync(descriptor);
    }
  } catch (error) {
    if (!exists(error)) throw error;
  }
}

function checkSidecars(path: string, databaseExists: boolean, migrate: boolean): void {
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const sidecar = privateFile(`${path}${suffix}`, migrate && databaseExists);
    if (sidecar && !databaseExists) throw new Error("Unexpected session database sidecar.");
  }
}

/** Validate the private store before opening SQLite and recheck its identity after opening. */
export function sessionFileGuard(path: string, create: boolean): SessionFileGuard | undefined {
  const directoryPath = dirname(path);
  const directory = privateDirectory(directoryPath, create);
  if (!directory) return undefined;
  let database = privateFile(path, true);
  checkSidecars(path, database !== undefined, true);
  if (!database && create) {
    createDatabase(path);
    database = privateFile(path, false);
  }
  if (!database) return undefined;
  const originalDirectory = directory;
  const original = database;
  function check(): void {
    const currentDirectory = privateDirectory(directoryPath, false);
    const current = privateFile(path, false);
    if (
      !currentDirectory ||
      !current ||
      !sameInode(originalDirectory, currentDirectory) ||
      !sameInode(original, current)
    )
      throw new Error("Session database location changed.");
    checkSidecars(path, true, false);
  }
  check();
  return { check };
}
