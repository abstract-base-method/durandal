import { DirectoryResults } from "../core/directory-results.ts";
import type { Directory, DirectoryEntry } from "../core/index.ts";
import type { SearchEngine, SearchQuery } from "./engine.ts";
import { nativeSearch } from "./native.ts";
import { ripgrep } from "./ripgrep.ts";

const findHits: SearchEngine = async (directory, query, signal) => {
  try {
    return await ripgrep(directory, query, signal);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    return nativeSearch(directory, query, signal);
  }
};

export async function search(
  directory: Directory,
  query: SearchQuery,
  signal?: AbortSignal,
): Promise<string> {
  const hits = await findHits(directory, query, signal);
  const metadata = new Map<string, DirectoryEntry>();
  const rows = new DirectoryResults();
  for (const hit of hits) {
    signal?.throwIfAborted();
    let entry = metadata.get(hit.path);
    if (!entry) {
      entry = await directory.describe(hit.path);
      metadata.set(hit.path, entry);
    }
    rows.append({ ...entry, ...hit });
  }
  return rows.json();
}
