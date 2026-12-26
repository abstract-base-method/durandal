import type { Terminal } from "@earendil-works/pi-tui";

type TurnState = "idle" | "working" | "done" | "error";
const messages = {
  question: "Question needs an answer",
  permission: "Tool approval needed",
  done: "Turn complete",
};

export class TerminalStatus {
  private readonly terminal: Terminal;
  private readonly notifications: boolean;
  private turn: TurnState | "clear" = "idle";
  private blocked = false;

  constructor(terminal: Terminal, notifications: boolean) {
    this.terminal = terminal;
    this.notifications = notifications;
    this.reportTurn();
  }

  setTurn(state: TurnState): void {
    if (this.turn === "clear" || this.turn === state) return;
    this.turn = state;
    if (!this.blocked) this.reportTurn();
    if (state === "done") this.notify(state);
  }

  // Dialogs are serialized across agents. Restore the current turn, not a snapshot from opening.
  block(kind: "question" | "permission"): void {
    if (this.turn === "clear") return;
    this.blocked = true;
    this.terminal.setProgramStatus({
      state: "blocked",
      app: "durandal",
      kind,
      message: messages[kind],
    });
    this.notify(kind);
  }

  unblock(): void {
    this.blocked = false;
    if (this.turn !== "clear") this.reportTurn();
  }

  private reportTurn(): void {
    this.terminal.setProgramStatus({ state: this.turn, app: "durandal" });
  }

  private notify(event: keyof typeof messages): void {
    // OSC 9 reaches desktop notifications. Never include chat or tool content here.
    if (this.notifications) this.terminal.write(`\x1b]9;Durandal: ${messages[event]}\x07`);
  }

  [Symbol.dispose](): void {
    this.turn = "clear";
    this.terminal.setProgramStatus({ state: "clear" });
  }
}
