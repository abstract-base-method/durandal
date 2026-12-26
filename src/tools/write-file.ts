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

const schema = obj({ path: parameters.path, content: str() });

export function writeFile(writer: FileWriter): ToolRegistration {
  return defineTool({
    name: "write_file",
    description: "Create or overwrite a whole UTF-8 file. The parent directory must exist.",
    parameters: schema,
    async execute(
      { path, content }: Static<typeof schema>,
      _api: ToolExecutionApi,
      ctx: ToolContext,
    ): Promise<ToolExecutionResult> {
      await writer.write(path, content, ctx.abortSignal);
      return textResult(`Wrote ${Buffer.byteLength(content)} bytes to ${path}`);
    },
  });
}
