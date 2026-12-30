import { HStack, type TuiAltScreen, truncateToWidth, VStack } from "@earendil-works/pi-tui";
import type { Chat, Prompt, TodoNode } from "../chat/session.ts";
import type { Setting } from "../commands/index.ts";
import { AgentBrowser } from "./agent-browser.ts";
import { Commands } from "./commands.ts";
import { Composer } from "./composer.ts";
import { FileCompletion } from "./file-completion.ts";
import { headerRows } from "./header.ts";
import { Picker } from "./picker.ts";
import type { SkillCompletion } from "./skill-completion.ts";
import { statusRows } from "./status.ts";
import { style } from "./style.ts";
import { TodoPanel } from "./todo-panel.ts";
import { Transcript } from "./transcript.ts";
import { workspace } from "./workspace.ts";

export class Screen {
  agents: AgentBrowser | undefined;
  private readonly layout: HStack;
  readonly todos: TodoPanel;
  private readonly tui: TuiAltScreen;
  readonly commands = new Commands();
  readonly transcript = new Transcript();
  readonly scroll = this.transcript.scroll;
  readonly composer: Composer;
  readonly files: FileCompletion;
  skillCompletion: SkillCompletion | undefined;
  private filePickerVisible = false;
  private session: string;
  private title = "";
  private savedTerminalTitle = false;
  theme: string | undefined;
  model: string | undefined;
  decisionModel: string | undefined;
  private decisionSource: string | undefined;
  goal: { status: "active" | "complete"; summary: string } | undefined;
  notice = "";
  help = false;
  turn:
    | { started: number; reviewing: boolean; pending: readonly Prompt[]; steering?: string[] }
    | undefined;
  picker: Picker | undefined;
  mode: Chat["permissions"]["mode"];
  effort: Chat["effort"] = "off";
  queued: Chat["queued"];

  constructor(
    tui: TuiAltScreen,
    session: string,
    mode: Chat["permissions"]["mode"] = "by-tool",
    cwd: string = process.cwd(),
  ) {
    this.tui = tui;
    this.session = session;
    this.mode = mode;
    this.composer = new Composer(tui);
    this.files = new FileCompletion(cwd, (): void => tui.requestRender());
    const header = {
      render: (width: number): string[] =>
        headerRows(width, this, this.session, this.title, this.decisionSource),
      invalidate: (): void => {},
    };
    const showWorkspace = ({ width, height }: { width: number; height: number }): boolean =>
      width >= 38 &&
      height >= 18 &&
      !this.transcript.hasConversation &&
      !(this.notice && this.model) &&
      !this.turn &&
      !this.help &&
      !this.picker &&
      !this.composer.editor.getText() &&
      !tui.hasOverlay();
    const start = {
      render: (width: number): string[] => workspace(width, cwd, Boolean(this.model)),
      invalidate(): void {},
    };
    const spacer = { render: (): string[] => [], invalidate(): void {} };
    const composer = {
      render: (width: number): string[] =>
        this.renderComposer(width, tui.terminal.rows, tui.hasOverlay()),
      invalidate: (): void => this.composer.editor.invalidate(),
    };
    const sessionView = new VStack([
      {
        component: header,
        basis: "auto",
        visible: ({ height }: { height: number }): boolean =>
          height >= 10 && (!this.help || height >= 22),
      },
      { component: this.scroll, basis: 0, grow: 1, minSize: 1 },
      { component: start, basis: "auto", visible: showWorkspace },
      { component: spacer, basis: 0, grow: 2, visible: showWorkspace },
      { component: composer, basis: "auto", shrink: 1, minSize: 1 },
    ]);
    this.todos = new TodoPanel(tui);
    this.layout = new HStack([
      { component: sessionView, basis: 0, grow: 1 },
      { component: this.todos, basis: "auto", visible: this.todos.visible },
    ]);
    tui.setLayoutRoot(this.layout);
    tui.setFocus(this.composer.editor);
  }

  setTitle(text: string): void {
    const title = style.singleLine(text);
    if ((text && !title) || title === this.title) return;
    this.title = title;
    this.tui.requestRender();
    const { TERM } = process.env;
    if (TERM === "dumb") return;
    const { terminal } = this.tui;
    if (!this.savedTerminalTitle) {
      // Save both window and icon titles before the first OSC 0 update.
      terminal.write("\x1b[22;0t");
      this.savedTerminalTitle = true;
    }
    terminal.setTitle(title || "Durandal");
  }

  [Symbol.dispose](): void {
    this.todos.close();
    this.agents?.close();
    if (!this.savedTerminalTitle) return;
    this.savedTerminalTitle = false;
    const { terminal } = this.tui;
    // Clear the session title even on terminals without a title stack.
    terminal.setTitle("");
    terminal.write("\x1b[23;0t");
  }

  syncSettings(chat: Chat): void {
    this.session = chat.session;
    this.model = chat.model;
    this.decisionModel = chat.decisionModel;
    this.decisionSource = chat.decisionSelection.source;
    this.mode = chat.permissions.mode;
    this.effort = chat.effort;
    this.queued = chat.queued;
    if (this.turn) this.turn.reviewing = chat.reviewing;
    this.tui.requestRender();
  }

  readonly warn = (error: unknown): void => {
    this.notice = error instanceof Error ? error.message : String(error);
    this.tui.requestRender();
  };

  get visiblePicker(): Picker | undefined {
    return this.picker ?? this.skillCompletion?.picker;
  }

  get canSelectFile(): boolean {
    return this.filePickerVisible && this.files.selected !== undefined;
  }

  showAgents(read: Chat["agents"], warn: (error: unknown) => void): void {
    this.clearInput();
    this.agents = new AgentBrowser(
      this.tui,
      read,
      (): readonly TodoNode[] => this.todos.tasks,
      (error: unknown): void => {
        this.hideAgents();
        warn(error);
      },
    );
    this.tui.setFocus(null);
    this.tui.setLayoutRoot(this.agents.layout);
    this.agents.refresh();
  }

  hideAgents(): void {
    this.agents?.close();
    this.agents = undefined;
    this.tui.setLayoutRoot(this.layout);
    this.tui.setFocus(this.composer.editor);
    this.tui.requestRender();
  }

  showPicker(kind: Setting, values: readonly string[], query: string = ""): void {
    const { editor } = this.composer;
    const current = {
      model: this.queued?.name ?? this.model,
      effort: this.queued?.effort ?? this.effort,
      permissions: this.mode,
      theme: this.theme,
    }[kind];
    this.help = false;
    this.picker = new Picker({ kind, values, current, draft: editor.getExpandedText() });
    editor.setText(query);
  }

  clearInput(): void {
    const draft = this.picker?.options.draft ?? "";
    this.picker = undefined;
    this.composer.editor.setText(draft);
  }

  renderComposer(width: number, height: number, overlay: boolean = false): string[] {
    this.filePickerVisible = false;
    if (overlay) return [];
    const filtering =
      this.visiblePicker?.options.kind ??
      (this.files.active ? "file" : this.commands.selected ? "command" : undefined);
    const rows = this.composer.render(width, height, filtering);
    const limit = Math.max(0, height - rows.length - (this.help ? 1 : 4));
    this.filePickerVisible = filtering === "file" && limit > 0 && !this.transcript.selected;
    const status = statusRows(this, Math.max(1, width - 4), Math.max(1, limit)).slice(0, limit);
    return [...status, ...rows].map((row: string): string => truncateToWidth(row, width));
  }
}
