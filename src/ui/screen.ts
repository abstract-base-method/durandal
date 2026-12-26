import { type TuiAltScreen, truncateToWidth, VStack, visibleWidth } from "@earendil-works/pi-tui";
import type { Chat, Prompt } from "../chat/session.ts";
import type { Setting } from "../commands/index.ts";
import { AgentBrowser } from "./agent-browser.ts";
import { Commands } from "./commands.ts";
import { Composer } from "./composer.ts";
import { FileCompletion } from "./file-completion.ts";
import { Picker } from "./picker.ts";
import { statusRows } from "./status.ts";
import { style } from "./style.ts";
import { Transcript } from "./transcript.ts";

const { accent, bold, clean, dim } = style;

export class Screen {
  agents: AgentBrowser | undefined;
  private readonly layout: VStack;
  private readonly tui: TuiAltScreen;
  readonly commands = new Commands();
  readonly transcript = new Transcript();
  readonly scroll = this.transcript.scroll;
  readonly composer: Composer;
  readonly files: FileCompletion;
  private filePickerVisible = false;
  private session: string;
  private title = "";
  private savedTerminalTitle = false;
  model: string | undefined;
  decisionModel: string | undefined;
  private decisionSource: string | undefined;
  notice = "";
  help = false;
  turn: { started: number; reviewing: boolean; pending: readonly Prompt[] } | undefined;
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
      render: (width: number): string[] => {
        const mode = this.mode === "allow-all" ? style.warning(this.mode) : dim(this.mode);
        const prefix = ` ${style.success("›_")} ${style.heading(bold("Durandal"))}  ${dim("·")}  ${mode}  `;
        const effort = this.model ? dim(` · effort ${this.effort}`) : "";
        const suffix = `${effort}  ${dim(this.session)}`;
        const available = Math.max(1, width - visibleWidth(prefix + suffix));
        const model = this.model
          ? accent(truncateToWidth(clean(this.model), available))
          : dim("No model selected");
        const first = truncateToWidth(`${prefix}${model}${suffix}`, width);
        const rule = style.rule("─".repeat(width));
        const rows = [first];
        if (this.decisionModel) {
          const source = this.decisionSource ? dim(` · ${this.decisionSource}`) : "";
          const decision = dim(" Decision model · ") + accent(clean(this.decisionModel)) + source;
          rows.push(truncateToWidth(decision, width));
        }
        if (this.title) rows.push(truncateToWidth(` ${bold(this.title)}`, width));
        rows.push(rule);
        if (rows.length < 3) rows.push("");
        return rows;
      },
      invalidate: (): void => {},
    };
    const composer = {
      render: (width: number): string[] =>
        this.renderComposer(width, tui.terminal.rows, tui.hasOverlay()),
      invalidate: (): void => this.composer.editor.invalidate(),
    };
    this.layout = new VStack([
      {
        component: header,
        basis: "auto",
        visible: ({ height }: { height: number }): boolean => height >= 10,
      },
      { component: this.scroll, basis: 0, grow: 1, minSize: 1 },
      { component: composer, basis: "auto", shrink: 1, minSize: 1 },
    ]);
    tui.setLayoutRoot(this.layout);
    tui.setFocus(this.composer.editor);
  }

  setTitle(text: string): void {
    const title = clean(text)
      .replace(/\p{Bidi_Control}/gu, "")
      .replace(/\s+/gu, " ")
      .trim();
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

  get canSelectFile(): boolean {
    return this.filePickerVisible && this.files.selected !== undefined;
  }

  showAgents(read: Chat["agents"], warn: (error: unknown) => void): void {
    this.clearInput();
    this.agents = new AgentBrowser(this.tui, read, (error: unknown): void => {
      this.hideAgents();
      warn(error);
    });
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
      this.picker?.options.kind ??
      (this.files.active ? "file" : this.commands.selected ? "command" : undefined);
    const rows = this.composer.render(width, height, filtering);
    const limit = Math.max(0, height - rows.length - 4);
    this.filePickerVisible = filtering === "file" && limit > 0 && !this.transcript.selected;
    const status = statusRows(this, Math.max(1, width - 4), Math.max(1, limit)).slice(0, limit);
    return [...status, ...rows].map((row: string): string => truncateToWidth(row, width));
  }
}
