import type { Answer } from "@durandal/tools/answer";
import type { Question } from "@durandal/tools/question";
import { matchesKey, truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { style } from "../style.ts";
import { escapeTerminalText } from "../terminal-text.ts";
import { QuestionField } from "./field.ts";

const { dim, accent, bold } = style;

function questionText(text: string, multiline: boolean = false): string {
  return escapeTerminalText(text.replaceAll("\\", "\\\\"), multiline);
}

export class QuestionView {
  private readonly field: QuestionField;
  private offset = 0;
  private pageSize = 1;
  private follow = false;

  constructor(question: Question) {
    this.field = new QuestionField(question);
  }

  handleInput(data: string): Answer | undefined {
    if (matchesKey(data, "pageUp") || matchesKey(data, "pageDown")) {
      this.offset += matchesKey(data, "pageUp") ? -this.pageSize : this.pageSize;
      this.follow = false;
      return;
    }
    const cursor = this.field.cursor;
    const answer = this.field.handleInput(data);
    if (this.field.cursor !== cursor) this.follow = true;
    return answer;
  }

  private hints(): string {
    const { other, input, multiple } = this.field;
    if (other) return "Enter submit · Tab back · Esc cancel";
    if (input) return "Enter submit · Tab Other · Esc cancel";
    const action = multiple ? "Space toggle · Enter submit" : "Enter choose";
    return `↑↓ move · ${action} · Tab Other · Esc cancel`;
  }

  render(width: number, height: number, progress: string): string[] {
    const inner = Math.max(1, width - 4);
    const { question, choices, selected, cursor, input, multiple, error } = this.field;
    const body = wrapTextWithAnsi(questionText(question.question, true), inner).map(
      (line: string): string => `  ${bold(line)}`,
    );
    let active = 0;
    if (choices.length) {
      const labels = [...choices, "Other"];
      for (const [index, label] of labels.entries()) {
        const focused = index === cursor && !input;
        if (focused) active = body.length;
        const check =
          multiple && index < choices.length ? (selected.has(index) ? "[x] " : "[ ] ") : "";
        const rows = wrapTextWithAnsi(check + questionText(label), Math.max(1, inner - 2));
        for (const [i, row] of rows.entries()) {
          body.push(i ? `    ${row}` : ` ${style.choice(row, focused)}`);
        }
      }
    }
    const footer: string[] = [];
    if (input) {
      input.focused = true;
      footer.push(...input.render(width));
    }
    if (error) footer.push(`  ${style.signal(bold(error))}`);
    for (const hint of wrapTextWithAnsi(this.hints(), inner)) footer.push(dim(`  ${hint}`));
    this.pageSize = Math.max(1, height - footer.length - 4);
    const max = Math.max(0, body.length - this.pageSize);
    if (this.follow) {
      if (active < this.offset) this.offset = active;
      if (active >= this.offset + this.pageSize) this.offset = active - this.pageSize + 1;
    }
    this.offset = Math.max(0, Math.min(max, this.offset));
    const border = style.divider(width);
    const scroll = max ? " · PgUp/PgDn" : "";
    return [
      border,
      `  ${accent(escapeTerminalText(progress))}${dim(` · ${question.type}${scroll}`)}`,
      ...body.slice(this.offset, this.offset + this.pageSize),
      ...footer,
      border,
    ].map((line: string): string => truncateToWidth(line, width));
  }
}
