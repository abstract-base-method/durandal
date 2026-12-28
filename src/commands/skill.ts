import type { Command, CommandContext } from "./command.ts";

export const skill: Command = {
  name: "skill",
  aliases: ["skills"],
  argument: "[name]",
  description: "Browse skills or request one by name",
  duringTurn: true,
  execute(context: CommandContext, argument: string): void {
    const { actions } = context;
    if (!actions.skills.size) {
      actions.warn("No skills available. Check .agents/skills and read_file permissions.");
      return;
    }
    const name = argument.split(/\s/, 1)[0];
    if (!name) {
      context.showSkills();
      return;
    }
    if (!actions.skills.has(name)) {
      context.edit(`/skill ${argument}`);
      actions.warn("Unknown skill. Use /skills to browse available skills.");
      return;
    }
    const request = argument.slice(name.length).trim();
    actions.send({
      kind: "message",
      text: `Use the ${name} skill.${request ? `\n\n${request}` : ""}`,
    });
  },
};
