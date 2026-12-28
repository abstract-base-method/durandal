import type { ConversationId } from "@earendil-works/pi-durable";
import type { Static } from "@earendil-works/pi-schema";
import { Ignore } from "./ignore.ts";
import type { rangeSchema } from "./parameters.ts";
import { textFile } from "./text-file.ts";

export type OnRead = (path: string, id: ConversationId, signal?: AbortSignal) => Promise<void>;
type ReadRequest =
  { kind: "whole"; path: string } | ({ kind: "range" } & Static<typeof rangeSchema>);

export interface FileReader {
  read(request: ReadRequest, id: ConversationId, signal?: AbortSignal): Promise<string>;
}

export function createFileReader(onRead?: OnRead): FileReader {
  return {
    async read(request: ReadRequest, id: ConversationId, signal?: AbortSignal): Promise<string> {
      const { path } = request;
      await Ignore.check(path, false, signal);
      const result =
        request.kind === "range"
          ? await textFile.readRange(path, request.startLine, request.endLine, signal)
          : await textFile.read(path, signal);
      signal?.throwIfAborted();
      await onRead?.(path, id, signal);
      return result;
    },
  };
}
