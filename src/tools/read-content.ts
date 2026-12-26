import {
  defineTool,
  type ToolExecutionApi,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import type { Static } from "@earendil-works/pi-schema";
import type { OnRead } from "./agent-instructions.ts";
import { type ToolContext, textResult } from "./execution.ts";
import { Ignore } from "./ignore.ts";
import { rangeSchema } from "./parameters.ts";
import { selectLines } from "./select-lines.ts";
import { textFile } from "./text-file.ts";

export function readContent(onRead?: OnRead): ToolRegistration {
  return defineTool({
    name: "read_content",
    description:
      "Read a 1-based inclusive line range, preserving line endings. Git-ignored paths are unavailable.",
    parameters: rangeSchema,
    async execute(
      args: Static<typeof rangeSchema>,
      api: ToolExecutionApi,
      { abortSignal }: ToolContext,
    ): Promise<ToolExecutionResult> {
      await Ignore.check(args.path, false, abortSignal);
      const text = await textFile.read(args.path, abortSignal);
      const result = textResult(selectLines(text, args).text);
      await onRead?.(args.path, api.conversationId);
      return result;
    },
  });
}
