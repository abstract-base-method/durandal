import { type CommandEntry, commandEntries } from "../commands/index.ts";
import { commandDescription } from "./help.ts";
import { style } from "./style.ts";

export class Commands {
  private index = 0;
  private matches: readonly CommandEntry[] = [];

  filter(text: string, busy: boolean = false): void {
    this.index = 0;
    this.matches = text.startsWith("/")
      ? commandEntries.filter(
          ({ name, command }: CommandEntry): boolean =>
            (!busy || command.duringTurn) && name.startsWith(text.slice(1)),
        )
      : [];
  }

  get selected(): string | undefined {
    const command = this.matches[this.index];
    return command && `/${command.name}`;
  }

  move(direction: 1 | -1): void {
    const count = this.matches.length;
    if (count) this.index = (this.index + direction + count) % count;
  }

  render(limit: number): string[] {
    const start = Math.max(0, this.index - limit + 1);
    return this.matches
      .slice(start, start + limit)
      .map(({ name, command }: CommandEntry, index: number): string => {
        const label = `/${name}`.padEnd(14);
        const description =
          name === command.name ? commandDescription(command) : `Alias for /${command.name}`;
        const selected = index + start === this.index;
        return style.choice(label, selected) + (selected ? description : style.dim(description));
      });
  }
}
