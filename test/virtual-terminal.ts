import { ProcessTerminal, type ProgramStatus } from "@earendil-works/pi-tui";

export class VirtualTerminal extends ProcessTerminal {
  readonly notifications: string[] = [];
  readonly statuses: ProgramStatus[] = [];
  override get columns(): number {
    return 72;
  }
  override get rows(): number {
    return 18;
  }
  input: (data: string) => void = () => {};
  override start(input: (data: string) => void): void {
    this.input = input;
  }
  override stop(): void {}
  override write(data: string): void {
    if (data.startsWith("\x1b]9;")) this.notifications.push(data);
  }
  override setProgramStatus(status: ProgramStatus): void {
    this.statuses.push(status);
  }
  override hideCursor(): void {}
  override showCursor(): void {}
}
