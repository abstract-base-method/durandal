import { randomUUID } from "node:crypto";
import { SessionStore } from "../chat/session-store.ts";

export async function openSession(
  session: string = randomUUID().slice(0, 12),
  cwd: string = process.cwd(),
): Promise<{ session: string; storage: SessionStore }> {
  return { session, storage: new SessionStore(session, cwd) };
}
