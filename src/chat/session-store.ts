import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type Context, BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { Storage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { type SessionFileGuard, sessionFileGuard } from "./session-files.ts";

export const sessionNamePattern = /^[a-zA-Z0-9_-]{1,64}$/;

export function generateSessionName(): string {
  return randomUUID().slice(0, 12);
}

// On macOS, Bun needs write access to recreate SQLite's WAL sidecars after the last close.
const readOnly = !(process.platform === "darwin" && "bun" in process.versions);
interface ActiveDatabase {
  guard: SessionFileGuard;
  connections: number;
}

const activeDatabases = new Map<string, ActiveDatabase>();

function databaseGuard(path: string, create: boolean): SessionFileGuard | undefined {
  const active = activeDatabases.get(path);
  if (!active) return sessionFileGuard(path, create);
  active.guard.check();
  return active.guard;
}

function retainDatabase(path: string, guard: SessionFileGuard): () => void {
  const active = activeDatabases.get(path) ?? { guard, connections: 0 };
  active.connections++;
  activeDatabases.set(path, active);
  let retained = true;
  return (): void => {
    if (!retained) return;
    retained = false;
    active.connections--;
    if (active.connections === 0) activeDatabases.delete(path);
  };
}

function databasePath(cwd: string): string {
  return resolve(cwd, ".durandal", "sessions.db");
}

function metadata(path: string, create: true): DatabaseSync;
function metadata(path: string, create: false): DatabaseSync | undefined;
function metadata(path: string, create: boolean): DatabaseSync | undefined {
  const guard = databaseGuard(path, create);
  if (!guard) {
    if (create) throw new Error("Could not create the session database.");
    return undefined;
  }
  const db = new DatabaseSync(path, { readOnly: !create && readOnly });
  try {
    guard.check();
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function hasTable(db: DatabaseSync, table: string): boolean {
  return (
    db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table) !== undefined
  );
}

export class SessionStore {
  readonly name: string;
  readonly base: string;
  readonly directory: string;
  readonly path: string;

  static fresh(cwd: string): SessionStore {
    let store: SessionStore;
    do {
      store = new SessionStore(generateSessionName(), cwd);
    } while (store.exists());
    return store;
  }

  constructor(name: string, cwd: string) {
    if (!sessionNamePattern.test(name))
      throw new Error("Use 1–64 letters, numbers, underscores or hyphens for the session name.");
    this.name = name;
    this.base = realpathSync(resolve(cwd));
    this.path = databasePath(this.base);
    this.directory = dirname(this.path);
  }

  exists(): boolean {
    using db = metadata(this.path, false);
    if (!db) return false;
    return (
      hasTable(db, "sessions") &&
      db.prepare("SELECT 1 FROM sessions WHERE name=?").get(this.name) !== undefined
    );
  }

  names(): string[] {
    using db = metadata(this.path, false);
    if (!db) return [];
    if (!hasTable(db, "sessions")) return [];
    const sessions: string[] = [];
    const rows = db.prepare("SELECT name FROM sessions ORDER BY updated DESC, name").iterate();
    for (const { name } of rows) {
      if (typeof name === "string" && sessionNamePattern.test(name)) sessions.push(name);
    }
    return sessions;
  }

  static themePreference(cwd: string): string | undefined {
    const path = databasePath(realpathSync(resolve(cwd)));
    using db = metadata(path, false);
    if (!db) return;
    if (!hasTable(db, "theme_preference")) return;
    const row = db.prepare("SELECT name FROM theme_preference WHERE id=1").get();
    if (!row) return;
    const { name } = row;
    return typeof name === "string" ? name : undefined;
  }

  rememberTheme(name: string): void {
    using db = metadata(this.path, true);
    db.exec(`
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS theme_preference(
        id INTEGER PRIMARY KEY CHECK(id=1),
        name TEXT NOT NULL
      ) STRICT
    `);
    db.prepare("INSERT OR REPLACE INTO theme_preference(id, name) VALUES (1, ?)").run(name);
  }

  preference(): { name: string; effort: string } | undefined {
    using db = metadata(this.path, false);
    if (!db) return;
    if (!hasTable(db, "preference")) return;
    const row = db.prepare("SELECT name, effort FROM preference WHERE id=1").get();
    if (!row) return;
    const { name, effort } = row;
    if (typeof name === "string" && typeof effort === "string") return { name, effort };
    return undefined;
  }

  remember(name: string, effort: string): void {
    using db = metadata(this.path, true);
    db.exec(`
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS preference(
        id INTEGER PRIMARY KEY CHECK(id=1),
        name TEXT NOT NULL,
        effort TEXT NOT NULL
      ) STRICT
    `);
    db.prepare("INSERT OR REPLACE INTO preference(id, name, effort) VALUES (1, ?, ?)").run(
      name,
      effort,
    );
  }

  record(): void {
    using db = metadata(this.path, true);
    db.exec(`
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS sessions(name TEXT PRIMARY KEY, updated INTEGER NOT NULL) STRICT
    `);
    db.prepare(`
      INSERT INTO sessions(name, updated) VALUES (?, ?)
      ON CONFLICT(name) DO UPDATE SET updated=excluded.updated
    `).run(this.name, Date.now());
  }

  async openExisting(): Promise<Storage | undefined> {
    return this.exists() ? this.open() : undefined;
  }

  async open(): Promise<Storage> {
    const guard = databaseGuard(this.path, true);
    if (!guard) throw new Error("Could not create the session database.");
    const release = retainDatabase(this.path, guard);
    // Hex keeps case-sensitive session names distinct even in SQLite identifiers.
    let storage: Storage;
    try {
      storage = await openNodeSqliteStorage(this.path, {
        prefix: `s${Buffer.from(this.name).toString("hex")}_`,
      });
    } catch (error) {
      release();
      throw error;
    }
    const close = storage.close.bind(storage);
    storage.close = async (context: Context): Promise<void> => {
      await close(context);
      release();
    };
    try {
      guard.check();
    } catch (error) {
      await storage.close(ctx);
      throw error;
    }
    return storage;
  }
}
