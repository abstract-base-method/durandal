import {
  defineTool,
  type ToolExecutionApi,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { obj, type Static, str } from "@earendil-works/pi-schema";
import { type ToolContext, textResult } from "./execution.ts";
import type { FileWriter } from "./file-writer.ts";
import { parameters } from "./parameters.ts";
import { selectLines } from "./select-lines.ts";

const schema = obj({ ...parameters.range, content: str() });

export function writeContent(writer: FileWriter): ToolRegistration {
  return defineTool({
    name: "write_content",
    description:
      "Replace a 1-based inclusive line range in a UTF-8 file. Empty content deletes the selected lines. Preserves surrounding lines and line-ending style.",
    parameters: schema,
    async execute(
      args: Static<typeof schema>,
      _api: ToolExecutionApi,
      ctx: ToolContext,
    ): Promise<ToolExecutionResult> {
      const { path, content, startLine, endLine } = args;
      const replace = (text: string): string => selectLines(text, args).replace(content);
      await writer.write(path, replace, ctx.abortSignal);
      return textResult(`Replaced lines ${startLine}–${endLine} in ${path}`);
    },
  });
}
