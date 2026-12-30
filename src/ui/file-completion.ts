import type { Editor } from "@earendil-works/pi-tui";
import { rank, scanFiles } from "./file-matches.ts";
import { type Editable, replaceAtCursor } from "./replace-at-cursor.ts";
import { Selection } from "./selection.ts";
import { style } from "./style.ts";

interface Reference {
  line: number;
  start: number;
  prefix: string;
  suffix: string;
}

type FileEditor = Pick<Editor, "getCursor" | "getText">;

type Scan =
  | { state: "loading"; controller: AbortController }
  | { state: "ready"; paths: string[] }
  | { state: "failed" };

function referenceAtCursor(editor: FileEditor): Reference | undefined {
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
  private readonly matches = new Selection<string>();

  constructor(root: string, requestRender: () => void) {
    this.root = root;
    this.requestRender = requestRender;
  }

  get active(): boolean {
    return this.reference !== undefined;
  }

  get selected(): string | undefined {
    return this.matches.selected;
  }

  update(editor: FileEditor): void {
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
    this.matches.replace([]);
  }

  dismiss(): void {
    this.dismissed = this.reference;
    this.clear();
  }

  move(direction: 1 | -1): void {
    this.matches.move(direction);
  }

  complete(editor: FileEditor & Editable): void {
    const path = this.selected;
    const reference = this.reference;
    if (!path || !reference) return;
    this.clear();
    this.replacing = true;
    try {
      replaceAtCursor(editor, reference.prefix, reference.suffix, path);
      this.dismissed = referenceAtCursor(editor);
    } finally {
      this.replacing = false;
    }
  }

  render(limit: number): string[] {
    if (this.scan?.state === "loading") return [style.dim("  Searching files…")];
    if (this.scan?.state === "failed") return [style.dim("  Could not search files")];
    if (this.matches.selected === undefined) return [style.dim("  No matching files")];
    const count = Math.max(1, Math.min(7, limit - 1));
    const rows = this.matches.render(count, (path: string, selected: boolean): string => {
      const label = style.clean(path);
      return style.choice(label, selected);
    });
    return limit > 1 ? [style.dim(`  Files · ${this.matches.position}`), ...rows] : rows;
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
    this.matches.replace(rank(this.scan.paths, this.reference.prefix.slice(1)));
  }
}
