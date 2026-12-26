import type { Static } from "@earendil-works/pi-schema";
import {
  type FileReader,
  rangeSchema,
  selectLines,
  type ToolContext,
  type ToolExecutionApi,
  type ToolModule,
} from "../core/index.ts";

export const readContent: ToolModule<typeof rangeSchema, FileReader> = {
  name: "read_content",
  description:
    "Read a 1-based inclusive line range, preserving line endings. Git-ignored paths are unavailable.",
  parameters: rangeSchema,
  execute(
    args: Static<typeof rangeSchema>,
    reader: FileReader,
    { abortSignal }: ToolContext,
    { conversationId }: ToolExecutionApi,
  ): Promise<string> {
    const select = (text: string): string => selectLines(text, args).text;
    return reader.read(args.path, conversationId, abortSignal, select);
  },
};
