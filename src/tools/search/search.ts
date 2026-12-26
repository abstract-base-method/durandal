import type { Static } from "@earendil-works/pi-schema";
import { Directory, type DirectoryEntry } from "../directory.ts";
import type { Hit, SearchEngine } from "./engine.ts";
import { nativeSearch } from "./native.ts";
import { ripgrep } from "./ripgrep.ts";
import type { searchSchema } from "./schema.ts";

const findHits: SearchEngine = async (directory, query, signal) => {
  try {
    return await ripgrep(directory, query, signal);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    return nativeSearch(directory, query, signal);
  }
};

export async function search(
  args: Static<typeof searchSchema>,
  signal?: AbortSignal,
): Promise<(DirectoryEntry & Hit)[]> {
  const directory = new Directory(args);
  const hits = await findHits(directory, args, signal);
  const metadata = new Map<string, DirectoryEntry>();
  const rows = [];
  for (const hit of hits) {
    signal?.throwIfAborted();
    let entry = metadata.get(hit.path);
    if (!entry) {
      entry = await directory.describe(hit.path);
      metadata.set(hit.path, entry);
    }
    rows.push({ ...entry, ...hit });
  }
  return rows;
}
