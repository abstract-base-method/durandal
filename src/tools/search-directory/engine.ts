import type { Static } from "@earendil-works/pi-schema";
import type { Directory } from "../core/index.ts";
import type { searchSchema } from "./schema.ts";

export type Hit =
  { path: string; line?: never; text?: never } | { path: string; line: number; text: string };

export type SearchQuery = Pick<Static<typeof searchSchema>, "target" | "pattern">;

export type SearchEngine = (
  directory: Directory,
  query: SearchQuery,
  signal?: AbortSignal,
) => Promise<Hit[]>;
