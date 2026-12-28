import type { Message } from "@earendil-works/pi-ai";

export const projectSection = "project-instructions";
const skillsSection = "skill-catalog";
const historicalSections = ["developer", "skills", "trusted-project", "trusted-skills"];

/** Replace replayed guidance with the live snapshot at its latest system update. */
export function sanitizePromptGuidance(
  messages: readonly Message[],
  guidance: string | undefined,
  skills: string | undefined,
): Message[] {
  const first = messages.findIndex((message: Message): boolean => message.role === "system");
  const latest = messages.findLastIndex(
    (message: Message): boolean =>
      message.role === "system" && Object.hasOwn(message.sections ?? {}, projectSection),
  );
  const project = latest < 0 ? first : latest;
  const result = messages.map((message: Message, index: number): Message => {
    if (message.role !== "system") return message;
    const sections = { ...message.sections };
    for (const name of [...historicalSections, projectSection, skillsSection])
      delete sections[name];
    if (index === project && guidance)
      sections[projectSection] = `<${projectSection}>\n${guidance}\n</${projectSection}>`;
    if (index === first && skills)
      sections[skillsSection] = `<${skillsSection}>\n${skills}\n</${skillsSection}>`;
    return { ...message, sections };
  });
  if (first < 0 && (guidance || skills)) {
    const sections: Record<string, string> = {};
    if (guidance)
      sections[projectSection] = `<${projectSection}>\n${guidance}\n</${projectSection}>`;
    if (skills) sections[skillsSection] = `<${skillsSection}>\n${skills}\n</${skillsSection}>`;
    result.unshift({ role: "system", content: "", sections, timestamp: Date.now() });
  }
  return result;
}

export function removeHistoricalPromptGuidance(messages: readonly Message[]): Message[] {
  return messages.map((message: Message): Message => {
    if (message.role !== "system") return message;
    const sections = { ...message.sections };
    for (const name of historicalSections) delete sections[name];
    return { ...message, sections };
  });
}
