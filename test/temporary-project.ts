import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";

export async function temporaryProject(t: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "durandal-test-"));
  t.after((): Promise<void> => rm(root, { recursive: true, force: true }));
  return realpath(root);
}
