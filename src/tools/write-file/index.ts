import { obj, type Static, str } from "@earendil-works/pi-schema";
import {
  type FileWriter,
  parameters,
  type ToolContext,
  type ToolExecutionApi,
  type ToolModule,
} from "../core/index.ts";

const schema = obj({ path: parameters.path, content: str() });

export const writeFile: ToolModule<typeof schema, FileWriter> = {
  name: "write_file",
  description: "Create or overwrite a whole UTF-8 file. The parent directory must exist.",
  parameters: schema,
  async execute(
    { path, content }: Static<typeof schema>,
    writer: FileWriter,
    context: ToolContext,
    api: ToolExecutionApi,
  ): Promise<string> {
    const diff = await writer.write(path, content, context.abortSignal);
    if (diff !== undefined) await api.details({ diff }, context);
    return `Wrote ${Buffer.byteLength(content)} bytes to ${path}`;
  },
};
