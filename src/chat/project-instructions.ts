import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { agentInstructions, type InstructionFile } from "@durandal/tools";
import { BACKGROUND_CONTEXT, type Context, withAbortSignal } from "@earendil-works/chord/context";
import {
  type Conversation,
  type ConversationId,
  type DocumentReader,
  type PromptInput,
  type PromptSection,
  section,
} from "@earendil-works/pi-durable";
import {
  checkInstructionLimits,
  guidanceDocument,
  instructionLimits,
  recordInstructions,
} from "./instructions.ts";
import { projectSection } from "./prompt-sections.ts";

interface ProjectOptions {
  base: string;
  conversation(id: ConversationId, context: Context): Promise<Conversation | undefined>;
  onRoot(file: InstructionFile): void;
  changed(): void;
}

interface InstructionSnapshot {
  files: readonly InstructionFile[];
  changed: boolean;
}

function render(files: readonly InstructionFile[]): string | undefined {
  return (
    files
      .filter((file: InstructionFile): boolean => !!file.text)
      .map((file: InstructionFile): string => `Instructions from ${file.path}\n${file.text}`)
      .join("\n\n") || undefined
  );
}

/** Discovers project guidance and validates restored paths against the current launch. */
export class ProjectInstructions {
  private readonly options: ProjectOptions;
  private readonly validated = new Map<string, InstructionFile>();

  constructor(options: ProjectOptions) {
    this.options = options;
  }

  private local(path: string): boolean {
    const name = relative(this.options.base, path);
    return (
      resolve(path) === path && !isAbsolute(name) && name !== ".." && !name.startsWith(`..${sep}`)
    );
  }

  recognizes(path: string): boolean {
    return this.local(path) && basename(path) === "AGENTS.md";
  }

  private async load(
    directory: string,
    signal: AbortSignal | undefined,
    refresh: boolean,
  ): Promise<InstructionFile> {
    const path = join(directory, "AGENTS.md");
    signal?.throwIfAborted();
    const cached = this.validated.get(path);
    if (cached && !refresh) return cached;
    const file = await agentInstructions(directory, signal);
    signal?.throwIfAborted();
    return file;
  }

  private remember(files: readonly InstructionFile[]): void {
    for (const file of files) {
      this.validated.delete(file.path);
      this.validated.set(file.path, file);
      if (dirname(file.path) === this.options.base) this.options.onRoot(file);
    }
    let bytes = 0;
    for (const file of this.validated.values()) bytes += Buffer.byteLength(file.text);
    for (const [path, file] of this.validated) {
      if (bytes <= instructionLimits.bytes && this.validated.size <= instructionLimits.files + 1)
        break;
      this.validated.delete(path);
      bytes -= Buffer.byteLength(file.text);
    }
  }

  private async record(
    id: ConversationId,
    files: readonly InstructionFile[],
    context: Context,
    action: "read" | "refresh",
  ): Promise<void> {
    const conversation = await this.options.conversation(id, context);
    if (!conversation) return;
    context.abortSignal?.throwIfAborted();
    if (await recordInstructions(conversation, files, action, context)) this.options.changed();
  }

  async launch(signal?: AbortSignal): Promise<void> {
    this.remember([await this.load(this.options.base, signal, true)]);
  }

  /** Called only after a file or range read has succeeded with the authorized path. */
  readonly onRead = async (
    path: string,
    id: ConversationId,
    signal?: AbortSignal,
  ): Promise<void> => {
    if (!this.local(path)) return;
    const directories = [this.options.base];
    const parent = relative(this.options.base, dirname(path));
    if (parent) {
      let directory = this.options.base;
      for (const name of parent.split(sep)) {
        directory = join(directory, name);
        directories.push(directory);
      }
    }
    const files: InstructionFile[] = [];
    for (const directory of directories) {
      const file = await this.load(directory, signal, true);
      files.push(file);
      if (file.text) checkInstructionLimits(files);
    }
    const context = signal ? withAbortSignal(signal, BACKGROUND_CONTEXT) : BACKGROUND_CONTEXT;
    await this.record(id, files, context, "read");
    this.remember(files);
  };

  private async snapshot(
    read: DocumentReader,
    id: ConversationId,
    context: Context,
  ): Promise<InstructionSnapshot> {
    const stored = (await read.snapshot(guidanceDocument, id, context))?.files ?? {};
    const directories = new Set([this.options.base]);
    // Stored text is evidence of a prior discovery. Reopen only valid project paths.
    for (const path of Object.keys(stored)) {
      if (this.recognizes(path)) directories.add(dirname(path));
    }
    const files: InstructionFile[] = [];
    for (const directory of [...directories].sort()) {
      const file = await this.load(directory, context.abortSignal, false);
      files.push(file);
      if (file.text) checkInstructionLimits(files);
    }
    this.remember(files);
    const active = files.filter((file: InstructionFile): boolean => !!file.text);
    return {
      files: active,
      changed:
        Object.keys(stored).length !== active.length ||
        active.some((file: InstructionFile): boolean => (stored[file.path] ?? "") !== file.text),
    };
  }

  readonly section: PromptSection = section(
    projectSection,
    async ({ read, conversationId }: PromptInput, context: Context): Promise<string | undefined> =>
      render((await this.snapshot(read, conversationId, context)).files),
  );

  async current(
    read: DocumentReader,
    id: ConversationId,
    context: Context,
  ): Promise<string | undefined> {
    const snapshot = await this.snapshot(read, id, context);
    if (snapshot.changed) await this.record(id, snapshot.files, context, "refresh");
    context.abortSignal?.throwIfAborted();
    return render(snapshot.files);
  }
}
