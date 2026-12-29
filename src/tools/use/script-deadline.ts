const limitMs = 60_000;

// A pending prompt alone is not enough to pause: the VM may still be running
// code after an earlier result. It consumes replies in call order, starting at 1.
export class ScriptDeadline {
  private readonly calls = new Map<number, string>();
  private nextResult = 0;
  private approvals = 0;
  private remaining = limitMs;
  private started = 0;
  private timer: NodeJS.Timeout | undefined;
  private readonly controller: AbortController;

  constructor(controller: AbortController) {
    this.controller = controller;
    this.update();
  }

  idle(sequence: number): void {
    this.nextResult = sequence + 1;
    this.update();
  }

  startCall(id: number, name: string): void {
    this.calls.set(id, name);
    this.update();
  }

  finishCall(id: number): void {
    this.calls.delete(id);
    this.update();
  }

  readonly approval = (waiting: boolean): void => {
    this.approvals += waiting ? 1 : -1;
    this.update();
  };

  private update(): void {
    if (this.controller.signal.aborted) return;
    const next = this.calls.get(this.nextResult);
    if (next !== undefined && (next === "question" || this.approvals > 0)) {
      if (this.timer === undefined) return;
      this.remaining -= performance.now() - this.started;
      this.close();
    } else if (this.timer === undefined) {
      this.started = performance.now();
      this.timer = setTimeout((): void => {
        this.controller.abort(new Error(`Execution timed out after ${limitMs} ms`));
      }, this.remaining);
    }
  }

  close(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
