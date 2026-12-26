import type { ConversationId } from "@earendil-works/pi-durable";
import { Ignore } from "./ignore.ts";
import { textFile } from "./text-file.ts";

export type OnRead = (path: string, id: ConversationId) => Promise<void>;
type Select = (text: string) => string;

export interface FileReader {
  read(path: string, id: ConversationId, signal?: AbortSignal, select?: Select): Promise<string>;
}

export function createFileReader(onRead?: OnRead): FileReader {
  return {
    async read(
      path: string,
      id: ConversationId,
      signal?: AbortSignal,
      select?: Select,
    ): Promise<string> {
      await Ignore.check(path, false, signal);
      const text = await textFile.read(path, signal);
      const result = select ? select(text) : text;
      // A failed selection must not load instructions for this directory.
      await onRead?.(path, id);
      return result;
    },
  };
}
