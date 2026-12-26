import type { Answer } from "@durandal/tools/answer";
import type { Question } from "@durandal/tools/question";
import { Input, matchesKey } from "@earendil-works/pi-tui";

export class QuestionField {
  readonly question: Question;
  readonly choices: readonly string[];
  readonly selected = new Set<number>();
  cursor = 0;
  other = false;
  error = "";
  private readonly custom = new Input({ prompt: "  Other › ", placeholder: "Type your answer" });
  private readonly standard: Input | undefined;

  constructor(question: Question) {
    this.question = question;
    if (question.type === "text" || question.type === "number") {
      this.standard = new Input({
        prompt: "  › ",
        placeholder: question.type === "number" ? "Enter a number" : "Type your answer",
      });
    }
    this.choices =
      "options" in question ? question.options : question.type === "boolean" ? ["Yes", "No"] : [];
  }

  get input(): Input | undefined {
    return this.other ? this.custom : this.standard;
  }

  get multiple(): boolean {
    return this.question.type === "multi-select";
  }

  private get picked(): string[] {
    return this.choices.filter((_: string, i: number): boolean => this.selected.has(i));
  }

  handleInput(data: string): Answer | undefined {
    this.error = "";
    if (matchesKey(data, "tab")) {
      this.other = !this.other;
      return;
    }
    if (this.input) {
      if (matchesKey(data, "enter")) return this.submitText(this.input.getValue());
      this.input.handleInput(data);
      return;
    }
    const count = this.choices.length + 1;
    if (matchesKey(data, "up")) this.cursor = (this.cursor + count - 1) % count;
    else if (matchesKey(data, "down")) this.cursor = (this.cursor + 1) % count;
    else if (matchesKey(data, "enter") || matchesKey(data, "space")) {
      const choice = this.choices[this.cursor];
      if (choice === undefined) {
        this.other = true;
        return;
      }
      if (this.multiple) {
        if (matchesKey(data, "space")) {
          if (!this.selected.delete(this.cursor)) this.selected.add(this.cursor);
        } else if (this.selected.size) return { answer: this.picked };
        else this.error = "Select at least one option with Space.";
      } else if (matchesKey(data, "enter")) {
        return { answer: this.question.type === "boolean" ? this.cursor === 0 : choice };
      }
    }
    return;
  }

  private submitText(value: string): Answer | undefined {
    const text = value.trim();
    if (!text) {
      this.error = "Enter an answer.";
      return;
    }
    if (this.other) return this.multiple ? { answer: this.picked, other: text } : { other: text };
    if (this.question.type !== "number") return { answer: text };
    const number = Number(text);
    if (!Number.isFinite(number) || !/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(text)) {
      this.error = "Enter a finite number or use Tab for Other.";
      return;
    }
    return { answer: number };
  }
}
