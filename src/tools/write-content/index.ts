import { obj, str } from "@earendil-works/pi-schema";
import { type FileWriter, parameters, selectLines, type ToolExecutor } from "../core/index.ts";

const schema = obj({ ...parameters.range, content: str() });

const execute: ToolExecutor<typeof schema, FileWriter> = async (args, writer, context, api) => {
  const { path, content, startLine, endLine } = args;
  const replace = (text: string): string => selectLines(text, args).replace(content);
  const diff = await writer.write(path, replace, context.abortSignal);
  if (diff !== undefined) await api.details({ diff }, context);
  return `Replaced lines ${startLine}–${endLine} in ${path}`;
};

export const writeContent = {
  name: "write_content",
  description:
    "Replace a 1-based inclusive line range in a UTF-8 file. Empty content deletes the selected lines. Preserves surrounding lines and line-ending style.",
  parameters: schema,
  execute,
};
