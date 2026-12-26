import type { Answer } from "@durandal/tools/answer";
import type { Question } from "@durandal/tools/question";
import { isKeyRelease, matchesKey, type TuiAltScreen } from "@earendil-works/pi-tui";
import type { TerminalStatus } from "../terminal-status.ts";
import { QuestionView } from "./view.ts";

export async function requestAnswers(
  tui: TuiAltScreen,
  questions: readonly Question[],
  signal?: AbortSignal,
  agent: string = "root",
  status?: TerminalStatus,
): Promise<Answer[] | undefined> {
  const first = questions[0];
  if (!first || signal?.aborted) return;
  const answers: Answer[] = [];
  const pending = Promise.withResolvers<Answer[] | undefined>();
  const cancel = (): void => pending.resolve(undefined);
  let view = new QuestionView(first);
  const dialog = {
    capturesViewportInput: true,
    invalidate(): void {},
    render(width: number): string[] {
      return view.render(
        width,
        tui.terminal.rows,
        `Question ${answers.length + 1} of ${questions.length} · ${agent}`,
      );
    },
    handleInput(data: string): void {
      if (isKeyRelease(data)) return;
      if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c") || matchesKey(data, "ctrl+d")) {
        cancel();
        return;
      }
      const answer = view.handleInput(data);
      if (answer) {
        answers.push(answer);
        const next = questions[answers.length];
        if (!next) {
          pending.resolve(answers);
          return;
        }
        view = new QuestionView(next);
      }
      tui.requestRender();
    },
  };
  const overlay = tui.showOverlay(dialog, { width: "100%" });
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    status?.block("question");
    return await pending.promise;
  } finally {
    signal?.removeEventListener("abort", cancel);
    overlay.hide();
    status?.unblock();
  }
}
