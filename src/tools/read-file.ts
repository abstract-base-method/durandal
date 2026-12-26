import {
  defineTool,
  type ToolExecutionApi,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { obj, type Static } from "@earendil-works/pi-schema";
import type { OnRead } from "./agent-instructions.ts";
import { type ToolContext, textResult } from "./execution.ts";
import { Ignore } from "./ignore.ts";
import { parameters } from "./parameters.ts";
import { textFile } from "./text-file.ts";

const schema = obj({ path: parameters.path });

export function readFile(onRead?: OnRead): ToolRegistration {
  return defineTool({
    name: "read_file",
    description:
      "Read a whole UTF-8 text file. For a specific line range use read_content. Git-ignored paths are unavailable.",
    parameters: schema,
    async execute(
      { path }: Static<typeof schema>,
      api: ToolExecutionApi,
      { abortSignal }: ToolContext,
    ): Promise<ToolExecutionResult> {
      await Ignore.check(path, false, abortSignal);
      const result = textResult(await textFile.read(path, abortSignal));
      await onRead?.(path, api.conversationId);
      return result;
    },
  });
}
