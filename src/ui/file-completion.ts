import type { Editor } from "@earendil-works/pi-tui";
import { rank, scanFiles } from "./file-matches.ts";
import { style } from "./style.ts";

interface Reference {
  line: number;
  start: number;
  prefix: string;
  suffix: string;
}

type Scan =
  | { state: "loading"; controller: AbortController }
  | { state: "ready"; paths: string[] }
  | { state: "failed" };

const graphemes = new Intl.Segmenter();

function referenceAtCursor(editor: Editor): Reference | undefined {
  const { line, col } = editor.getCursor();
  const row = editor.getText().split("\n")[line] ?? "";
  const prefix = /(?:^|\s)(\$[^\s$]*)$/u.exec(row.slice(0, col))?.[1];
  if (!prefix) return undefined;
  const suffix = /^[^\s$]*/u.exec(row.slice(col))?.[0] ?? "";
  return { line, start: col - prefix.length, prefix, suffix };
}

function sameStart(a: Reference, b: Reference): boolean {
  return a.line === b.line && a.start === b.start;
}

function sameReference(a: Reference, b: Reference | undefined): boolean {
  return Boolean(b && sameStart(a, b) && a.prefix === b.prefix && a.suffix === b.suffix);
}

export class FileCompletion {
  private readonly root: string;
  private readonly requestRender: () => void;
  private scan: Scan | undefined;
  private reference: Reference | undefined;
  private dismissed: Reference | undefined;
  private replacing = false;
  private matches: string[] = [];
  private index = 0;

  constructor(root: string, requestRender: () => void) {
    this.root = root;
    this.requestRender = requestRender;
  }

  get active(): boolean {
    return this.reference !== undefined;
  }

  get selected(): string | undefined {
    return this.matches[this.index];
  }

  update(editor: Editor): void {
    if (this.replacing) return;
    const next = referenceAtCursor(editor);
    if (next && sameReference(next, this.dismissed)) return;
    this.dismissed = undefined;
    if (!next) {
      this.clear();
      return;
    }
    const previous = this.reference;
    if (sameReference(next, previous)) return;
    if (!previous || !sameStart(next, previous)) this.clear();
    this.reference = next;
    if (!this.scan) this.start();
    else if (next.prefix !== previous?.prefix) this.filter();
  }

  clear(): void {
    if (this.scan?.state === "loading") this.scan.controller.abort();
    this.scan = undefined;
    this.reference = undefined;
    this.matches = [];
    this.index = 0;
  }

  dismiss(): void {
    this.dismissed = this.reference;
    this.clear();
  }

  move(direction: 1 | -1): void {
    const count = this.matches.length;
    if (count) this.index = (this.index + count + direction) % count;
  }

  complete(editor: Editor): void {
    const path = this.selected;
    const reference = this.reference;
    if (!path || !reference) return;
    this.clear();
    this.replacing = true;
    try {
      // Use editor operations to keep the caret and surrounding draft in place.
      const before = Array.from(graphemes.segment(reference.prefix)).length;
      const after = Array.from(graphemes.segment(reference.suffix)).length;
      for (let i = 0; i < before; i++) editor.handleInput("\x7f");
      for (let i = 0; i < after; i++) editor.handleInput("\x1b[3~");
      editor.insertTextAtCursor(path);
      this.dismissed = referenceAtCursor(editor);
    } finally {
      this.replacing = false;
    }
  }

  render(limit: number): string[] {
    if (this.scan?.state === "loading") return [style.dim("  Searching files…")];
    if (this.scan?.state === "failed") return [style.dim("  Could not search files")];
    if (!this.matches.length) return [style.dim("  No matching files")];
    const count = Math.max(1, Math.min(7, limit - 1));
    const first = Math.max(0, this.index - count + 1);
    const rows = this.matches.slice(first, first + count).map((path: string, i: number): string => {
      const label = style.clean(path);
      return first + i === this.index ? style.accent(` › ${label}`) : style.dim(`   ${label}`);
    });
    return limit > 1
      ? [style.dim(`  Files · ${this.index + 1}/${this.matches.length}`), ...rows]
      : rows;
  }

  private start(): void {
    const controller = new AbortController();
    this.scan = { state: "loading", controller };
    scanFiles(this.root, controller.signal)
      .then((paths: string[]): void => {
        if (controller.signal.aborted) return;
        this.scan = { state: "ready", paths };
        this.filter();
        this.requestRender();
      })
      .catch((): void => {
        if (controller.signal.aborted) return;
        this.scan = { state: "failed" };
        this.requestRender();
      });
  }

  private filter(): void {
    if (this.scan?.state !== "ready" || !this.reference) return;
    this.matches = rank(this.scan.paths, this.reference.prefix.slice(1));
    this.index = 0;
  }
}
