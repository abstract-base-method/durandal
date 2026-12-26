import type { ToolRegistration } from "@earendil-works/pi-durable";
import {
  createFileReader,
  localDirectories,
  type OnRead,
  registerTool,
  SequentialFileWriter,
} from "./core/index.ts";
import { createDirectory } from "./create-directory/index.ts";
import { listDirectory } from "./list-directory/index.ts";
import { type Questions, questionTool } from "./question/index.ts";
import { readContent } from "./read-content/index.ts";
import { readFile } from "./read-file/index.ts";
import { searchDirectory } from "./search-directory/index.ts";
import { subagent, type Transit } from "./subagent/index.ts";
import { writeContent } from "./write-content/index.ts";
import { writeFile } from "./write-file/index.ts";

export { agentInstructions, filePaths, type InstructionFile } from "./core/index.ts";
export type { AgentRequest, Transit } from "./subagent/index.ts";

export function createTools(
  questions: Questions = { prompt: undefined },
  transit?: Transit,
  onRead?: OnRead,
): readonly ToolRegistration[] {
  const reader = createFileReader(onRead);
  const writer = new SequentialFileWriter();
  return [
    registerTool(readFile, reader),
    registerTool(writeFile, writer),
    registerTool(readContent, reader),
    registerTool(writeContent, writer),
    registerTool(listDirectory, localDirectories),
    registerTool(searchDirectory, localDirectories),
    registerTool(createDirectory, localDirectories),
    registerTool(questionTool, questions),
    registerTool(subagent, transit),
  ];
}
