import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Storage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

export const sessionNamePattern = /^[a-zA-Z0-9_-]{1,64}$/;

export function generateSessionName(): string {
  return randomUUID().slice(0, 12);
}

// On macOS, Bun needs write access to recreate SQLite's WAL sidecars after the last close.
const readOnly = !(process.platform === "darwin" && "bun" in process.versions);

function databasePath(cwd: string): string {
  return resolve(cwd, ".durandal", "sessions.db");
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
    this.base = resolve(cwd);
    this.path = databasePath(this.base);
    this.directory = dirname(this.path);
  }

  exists(): boolean {
    if (!existsSync(this.path)) return false;
    using db = new DatabaseSync(this.path, { readOnly });
    return (
      hasTable(db, "sessions") &&
      db.prepare("SELECT 1 FROM sessions WHERE name=?").get(this.name) !== undefined
    );
  }

  names(): string[] {
    if (!existsSync(this.path)) return [];
    using db = new DatabaseSync(this.path, { readOnly });
    if (!hasTable(db, "sessions")) return [];
    const sessions: string[] = [];
    const rows = db.prepare("SELECT name FROM sessions ORDER BY updated DESC, name").iterate();
    for (const { name } of rows) {
      if (typeof name === "string" && sessionNamePattern.test(name)) sessions.push(name);
    }
    return sessions;
  }

  static themePreference(cwd: string): string | undefined {
    const path = databasePath(cwd);
    if (!existsSync(path)) return;
    using db = new DatabaseSync(path, { readOnly });
    if (!hasTable(db, "theme_preference")) return;
    const row = db.prepare("SELECT name FROM theme_preference WHERE id=1").get();
    if (!row) return;
    const { name } = row;
    return typeof name === "string" ? name : undefined;
  }

  rememberTheme(name: string): void {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    using db = new DatabaseSync(this.path);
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
    if (!existsSync(this.path)) return;
    using db = new DatabaseSync(this.path, { readOnly });
    if (!hasTable(db, "preference")) return;
    const row = db.prepare("SELECT name, effort FROM preference WHERE id=1").get();
    if (!row) return;
    const { name, effort } = row;
    if (typeof name === "string" && typeof effort === "string") return { name, effort };
    return undefined;
  }

  remember(name: string, effort: string): void {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    using db = new DatabaseSync(this.path);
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
    using db = new DatabaseSync(this.path);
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

  open(): Promise<Storage> {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    // Hex keeps case-sensitive session names distinct even in SQLite identifiers.
    return openNodeSqliteStorage(this.path, {
      prefix: `s${Buffer.from(this.name).toString("hex")}_`,
    });
  }
}
