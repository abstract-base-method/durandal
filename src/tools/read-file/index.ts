import { obj, type Static } from "@earendil-works/pi-schema";
import {
  type FileReader,
  parameters,
  type ToolContext,
  type ToolExecutionApi,
  type ToolModule,
} from "../core/index.ts";

const schema = obj({ path: parameters.path });

export const readFile: ToolModule<typeof schema, FileReader> = {
  name: "read_file",
  description:
    "Read a whole UTF-8 text file. For a specific line range use read_content. Git-ignored paths are unavailable.",
  parameters: schema,
  execute(
    { path }: Static<typeof schema>,
    reader: FileReader,
    { abortSignal }: ToolContext,
    { conversationId }: ToolExecutionApi,
  ): Promise<string> {
    return reader.read({ kind: "whole", path }, conversationId, abortSignal);
  },
};
