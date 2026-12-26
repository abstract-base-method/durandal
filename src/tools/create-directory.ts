import { mkdir } from "node:fs/promises";
import {
  defineTool,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { bool, obj, opt, type Static } from "@earendil-works/pi-schema";
import { textResult } from "./execution.ts";
import { parameters } from "./parameters.ts";

const schema = obj({ path: parameters.path, recursive: opt(bool()) });

export const createDirectory: ToolRegistration = defineTool({
  name: "create_directory",
  description:
    "Create a directory. Set recursive to create missing parents and accept an existing directory.",
  parameters: schema,
  async execute({ path, recursive = false }: Static<typeof schema>): Promise<ToolExecutionResult> {
    await mkdir(path, { recursive });
    return textResult(`Directory ready: ${path}`);
  },
});
