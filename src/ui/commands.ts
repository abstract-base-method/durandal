import { type Command, commands } from "../commands/index.ts";
import { style } from "./style.ts";

export class Commands {
  private index = 0;
  private matches: readonly Command[] = [];

  filter(text: string, busy: boolean = false): void {
    this.index = 0;
    this.matches = text.startsWith("/")
      ? commands.filter(
          ({ name, duringTurn }: Command): boolean =>
            (!busy || duringTurn) && name.startsWith(text.slice(1)),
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

  render(limit: number, help: boolean): string[] {
    const choices = help ? commands : this.matches;
    const start = help ? 0 : Math.max(0, this.index - limit + 1);
    return choices
      .slice(start, start + limit)
      .map(({ name, description }: Command, index: number): string => {
        const label = `/${name}`.padEnd(14);
        const selected = !help && index + start === this.index;
        return style.choice(label, selected) + (selected ? description : style.dim(description));
      });
  }
}
