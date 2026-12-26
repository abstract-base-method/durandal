import { SessionStore } from "../chat/session-store.ts";

export async function openSession(
  session?: string,
  cwd: string = process.cwd(),
): Promise<{ session: string; storage: SessionStore }> {
  const storage = session === undefined ? SessionStore.fresh(cwd) : new SessionStore(session, cwd);
  return { session: storage.name, storage };
}
