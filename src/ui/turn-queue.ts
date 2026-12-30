import type { TuiAltScreen } from "@earendil-works/pi-tui";
import type { Line } from "../chat/line.ts";
import { type Chat, DecisionModelError, type Prompt, type TodoNode } from "../chat/session.ts";
import { setupHint } from "../chat/setup-hint.ts";
import type { Screen } from "./screen.ts";
import { style } from "./style.ts";
import type { TerminalStatus } from "./terminal-status.ts";

type Work = Prompt | { kind: "new" } | { kind: "reset" } | { kind: "resume" };

interface TurnQueue {
  send(prompt: Prompt): void;
  refreshTitle(): void;
  newSession(): void;
  reset(): void;
  abort(): void;
  close(): void;
}

export async function createTurnQueue(
  tui: TuiAltScreen,
  screen: Screen,
  chat: Chat,
  status: TerminalStatus,
  fail: (error: unknown) => void,
): Promise<TurnQueue> {
  const { editor } = screen.composer;
  const { transcript } = screen;
  const pending: Prompt[] = [];
  let history = await chat.history();
  screen.todos.update(await chat.todos());
  let interrupted = false;
  let revision = 0;
  let planRevision = 0;
  let shownSteers = 0;
  let titleRequest: AbortController | undefined;
  let summaryRequest: AbortController | undefined;
  let closed = false;

  function clearGoal(): void {
    summaryRequest?.abort();
    screen.goal = undefined;
  }

  function startGoal(text: string): void {
    screen.goal = { status: "active", summary: style.singleLine(text) };
    summaryRequest = new AbortController();
    const signal = AbortSignal.any([summaryRequest.signal, AbortSignal.timeout(15000)]);
    chat
      .requestGoalSummary(text, signal)
      .then((result: string | undefined): void => {
        if (signal.aborted || !screen.goal || !result) return;
        const summary = style.singleLine(result);
        if (summary) screen.goal.summary = summary;
        tui.requestRender();
      })
      .catch((): void => {
        // The request itself remains visible if the optional summary fails.
      });
  }

  function refreshTitle(): void {
    if (closed || !chat.model) return;
    titleRequest?.abort();
    titleRequest = new AbortController();
    const signal = AbortSignal.any([titleRequest.signal, AbortSignal.timeout(15000)]);
    chat
      .requestTitle(history, signal)
      .then((title: string | undefined): void => {
        if (!signal.aborted && title) screen.setTitle(title);
      })
      .catch((): void => {
        // A title is optional. Keep the last one if the provider fails.
      });
  }

  function refresh(): void {
    screen.syncSettings(chat);
    transcript.setHistory(history);
    transcript.setPartial("");
    if (!chat.model)
      screen.notice = chat.catalog.length
        ? "Choose a model with /model or connect another provider with /login."
        : setupHint;
  }

  async function execute(work: Work): Promise<void> {
    if (work.kind === "resume") return chat.resume();
    if (work.kind === "new") {
      const previous = chat.savedSession;
      await chat.newSession();
      if (previous) screen.notice = `Resume the previous chat with --session ${previous}`;
      return;
    }
    if (work.kind === "reset") return chat.reset();
    transcript.setHistory([
      ...history,
      { role: "user", text: work.text, ...(work.kind === "goal" && { goal: "start" }) },
    ]);
    tui.scrollToBottom();
    if (work.kind === "goal") {
      startGoal(work.text);
      await chat.goal(work.text);
      if (screen.goal && !interrupted) screen.goal.status = "complete";
    } else await chat.send(work.text);
  }

  async function run(work: Work): Promise<void> {
    interrupted = false;
    clearGoal();
    if (work.kind === "new" || work.kind === "reset") {
      titleRequest?.abort();
      planRevision++;
    }
    let failed = false;
    const isPrompt = work.kind === "message" || work.kind === "goal";
    if (isPrompt) {
      transcript.startTurn();
      status.setTurn("working");
    }
    const started = Date.now();
    shownSteers = 0;
    screen.turn = { started, reviewing: false, pending };
    screen.notice = "";
    let ticks = 0;
    const timer = setInterval((): void => {
      if (++ticks % 3 === 0) screen.agents?.refresh();
      screen.syncSettings(chat);
    }, 90);
    try {
      await execute(work);
    } catch (error) {
      if (error instanceof DecisionModelError) throw error;
      failed = true;
      screen.warn(error);
    } finally {
      clearInterval(timer);
      if (screen.goal?.status === "active") clearGoal();
      const duration = Date.now() - started;
      history = await chat.history();
      if (work.kind === "new" || work.kind === "reset") screen.todos.update(await chat.todos());
      screen.turn = undefined;
      screen.agents?.refresh();
      refresh();
      if (isPrompt) transcript.finishTurn(duration);
    }
    if (!failed && !interrupted) {
      if (work.kind === "new" || work.kind === "reset") screen.setTitle("");
      refreshTitle();
    }
    if ((interrupted || failed) && pending.length) {
      const count = pending.length;
      screen.notice =
        `${screen.notice} Canceled ${count} queued ${count === 1 ? "prompt" : "prompts"}. Press ↑ to recall.`.trim();
      pending.length = 0;
    }
    const next = pending.shift();
    if (next) return run(next);
    if (interrupted) status.setTurn("idle");
    else if (failed) status.setTurn("error");
    else status.setTurn(isPrompt ? "done" : "idle");
    screen.commands.filter(screen.picker ? "" : editor.getText());
  }

  const stopTodos = chat.onTodosChanged((): void => {
    const request = ++planRevision;
    chat
      .todos()
      .then((todos: TodoNode[]): void => {
        if (closed || request !== planRevision) return;
        screen.todos.update(todos);
        screen.agents?.refresh();
      })
      .catch((error: unknown): void => {
        if (!closed && request === planRevision) screen.warn(error);
      });
  });
  const stopHistory = chat.onToolsChanged((): void => {
    const { turn } = screen;
    if (!turn) return;
    const request = ++revision;
    const isCurrent = (): boolean => turn === screen.turn && request === revision;
    chat
      .history()
      .then((lines: Line[]): void => {
        if (!isCurrent()) return;
        if (turn.steering) {
          const placed = lines
            .slice(history.length)
            .filter((line: Line): boolean => line.role === "user" && line.goal === "steer").length;
          turn.steering.splice(0, placed - shownSteers);
          shownSteers = placed;
        }
        transcript.setHistory(lines);
        tui.requestRender();
      })
      .catch((error: unknown): void => {
        if (isCurrent()) screen.warn(error);
      });
  });
  const stopStream = chat.stream((text: string): void => {
    if (!screen.turn) return;
    transcript.setPartial(text);
    tui.requestRender();
  });
  refresh();
  if (chat.model) run({ kind: "resume" }).catch(fail);

  return {
    refreshTitle,
    send(prompt: Prompt): void {
      const draft = prompt.kind === "goal" ? `/goal ${prompt.text}` : prompt.text;
      if (!chat.model) {
        editor.setText(draft);
        refresh();
        return;
      }
      editor.addToHistory(draft);
      if (screen.turn) {
        if (prompt.kind === "message" && chat.steer(prompt.text)) {
          screen.turn.steering ??= [];
          screen.turn.steering.push(prompt.text);
        } else pending.push(prompt);
        tui.requestRender();
      } else run(prompt).catch(fail);
    },
    newSession(): void {
      run({ kind: "new" }).catch(fail);
    },
    reset(): void {
      run({ kind: "reset" }).catch(fail);
    },
    abort(): void {
      interrupted = true;
      clearGoal();
      chat.abort().catch(screen.warn);
    },
    close(): void {
      closed = true;
      clearGoal();
      titleRequest?.abort();
      revision++;
      stopTodos();
      stopHistory();
      stopStream();
    },
  };
}
