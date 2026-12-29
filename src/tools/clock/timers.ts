import { obj, str } from "@earendil-works/pi-schema";

export const timerParameters = obj({ name: str({ pattern: "\\S", maxLength: 128 }) });

interface Timer {
  name: string;
  startedAt: string;
  elapsedMs: number;
}

interface Start {
  startedAt: string;
  tick: number;
}

function snapshot(name: string, start: Start, now: number): Timer {
  return { name, startedAt: start.startedAt, elapsedMs: Math.floor(now - start.tick) };
}

export class SessionTimers {
  private readonly running = new Map<string, Start>();

  start(name: string): Timer {
    if (this.running.has(name)) throw new Error(`Timer already running: ${name}`);
    const start = { startedAt: new Date().toISOString(), tick: performance.now() };
    this.running.set(name, start);
    return snapshot(name, start, start.tick);
  }

  list(): Timer[] {
    const now = performance.now();
    return Array.from(
      this.running,
      ([name, start]: [string, Start]): Timer => snapshot(name, start, now),
    );
  }

  stop(name: string): Timer {
    const start = this.running.get(name);
    if (!start) throw new Error(`No running timer: ${name}`);
    this.running.delete(name);
    return snapshot(name, start, performance.now());
  }

  clear(): void {
    this.running.clear();
  }
}
