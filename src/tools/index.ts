import type { ToolRegistration } from "@earendil-works/pi-durable";
import type { OnRead } from "./agent-instructions.ts";
import { createDirectory } from "./create-directory.ts";
import { FileWriter } from "./file-writer.ts";
import { listDirectory } from "./list-directory.ts";
import { questionTool } from "./question.ts";
import type { Questions } from "./questions/questions.ts";
import { readContent } from "./read-content.ts";
import { readFile } from "./read-file.ts";
import { searchDirectory } from "./search-directory.ts";
import { subagent, type Transit } from "./subagent.ts";
import { writeContent } from "./write-content.ts";
import { writeFile } from "./write-file.ts";

export { agentInstructions, type InstructionFile } from "./agent-instructions.ts";
export { filePaths } from "./directory.ts";
export type { AgentRequest, Transit } from "./subagent.ts";

export function createTools(
  questions: Questions = { prompt: undefined },
  transit?: Transit,
  onRead?: OnRead,
): readonly ToolRegistration[] {
  const writer = new FileWriter();
  return [
    readFile(onRead),
    writeFile(writer),
    readContent(onRead),
    writeContent(writer),
    listDirectory,
    searchDirectory,
    createDirectory,
    questionTool(questions),
    subagent(transit),
  ];
}
