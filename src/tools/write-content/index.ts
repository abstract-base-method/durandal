import { obj, type Static, str } from "@earendil-works/pi-schema";
import {
  type FileWriter,
  parameters,
  selectLines,
  type ToolContext,
  type ToolExecutionApi,
  type ToolModule,
} from "../core/index.ts";

const schema = obj({ ...parameters.range, content: str() });

export const writeContent: ToolModule<typeof schema, FileWriter> = {
  name: "write_content",
  description:
    "Replace a 1-based inclusive line range in a UTF-8 file. Empty content deletes the selected lines. Preserves surrounding lines and line-ending style.",
  parameters: schema,
  async execute(
    args: Static<typeof schema>,
    writer: FileWriter,
    context: ToolContext,
    api: ToolExecutionApi,
  ): Promise<string> {
    const { path, content, startLine, endLine } = args;
    const replace = (text: string): string => selectLines(text, args).replace(content);
    const diff = await writer.write(path, replace, context.abortSignal);
    if (diff !== undefined) await api.details({ diff }, context);
    return `Replaced lines ${startLine}–${endLine} in ${path}`;
  },
};
