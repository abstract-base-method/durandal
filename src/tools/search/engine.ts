import type { Static } from "@earendil-works/pi-schema";
import type { Directory } from "../directory.ts";
import type { searchSchema } from "./schema.ts";

export type Hit =
  { path: string; line?: never; text?: never } | { path: string; line: number; text: string };

export type SearchEngine = (
  directory: Directory,
  query: Pick<Static<typeof searchSchema>, "target" | "pattern">,
  signal?: AbortSignal,
) => Promise<Hit[]>;
