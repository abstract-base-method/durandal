import { type CommandEntry, commandEntries } from "../commands/index.ts";
import { commandDescription } from "./help.ts";
import { Selection } from "./selection.ts";
import { style } from "./style.ts";

export class Commands {
  private readonly matches = new Selection<CommandEntry>();

  filter(text: string, busy: boolean = false): void {
    this.matches.replace(
      text.startsWith("/")
        ? commandEntries.filter(
            ({ name, command }: CommandEntry): boolean =>
              (!busy || command.duringTurn) && name.startsWith(text.slice(1)),
          )
        : [],
    );
  }

  get selected(): string | undefined {
    const command = this.matches.selected;
    return command && `/${command.name}`;
  }

  move(direction: 1 | -1): void {
    this.matches.move(direction);
  }

  render(limit: number): string[] {
    return this.matches.render(
      limit,
      ({ name, command }: CommandEntry, selected: boolean): string => {
        const label = `/${name}`.padEnd(14);
        const description =
          name === command.name ? commandDescription(command) : `Alias for /${command.name}`;
        return style.choice(label, selected) + (selected ? description : style.dim(description));
      },
    );
  }
}
