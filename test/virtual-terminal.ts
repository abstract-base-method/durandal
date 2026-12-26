import { ProcessTerminal } from "@earendil-works/pi-tui";

export class VirtualTerminal extends ProcessTerminal {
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
  override write(): void {}
  override hideCursor(): void {}
  override showCursor(): void {}
}
