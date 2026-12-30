import { obj, str } from "@earendil-works/pi-schema";
import { type FileWriter, parameters, type ToolExecutor } from "../core/index.ts";

const schema = obj({ path: parameters.path, content: str() });

const execute: ToolExecutor<typeof schema, FileWriter> = async (args, writer, context, api) => {
  const { path, content } = args;
  const diff = await writer.write(path, content, context.abortSignal);
  if (diff !== undefined) await api.details({ diff }, context);
  return `Wrote ${Buffer.byteLength(content)} bytes to ${path}`;
};

export const writeFile = {
  name: "write_file",
  description: "Create or overwrite a whole UTF-8 file. The parent directory must exist.",
  parameters: schema,
  execute,
};
