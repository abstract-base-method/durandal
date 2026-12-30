import type { Editor } from "@earendil-works/pi-tui";
import type { Chat } from "../chat/session.ts";
import { Picker } from "./picker.ts";
import { type Editable, replaceAtCursor } from "./replace-at-cursor.ts";

export function skillPicker(skills: Chat["skills"], mode: "inline" | "picker"): Picker {
  return new Picker({
    kind: "skill",
    mode,
    descriptions: skills,
    values: [...skills.keys()],
    current: undefined,
    draft: "",
  });
}

export interface SkillCompletion {
  picker: Picker;
  complete(): void;
}

export function skillCompletion(
  editor: Editable & Pick<Editor, "getCursor" | "getLines">,
  skills: Chat["skills"],
): SkillCompletion | undefined {
  if (!skills.size) return;
  const { line, col } = editor.getCursor();
  const row = editor.getLines()[line] ?? "";
  const match = /(?:^|\s)\/skills?(?:[ \t]+([\p{L}\p{N}\p{M}-]*))?$/u.exec(row.slice(0, col));
  if (!match) return;
  const rest = row.slice(col);
  const bare = match[1] === undefined;
  if (bare && /^\S/u.test(rest)) return;
  const prefix = match[1] ?? "";
  const suffix = bare ? "" : (/^[\p{L}\p{N}\p{M}-]*/u.exec(rest)?.[0] ?? "");
  const picker = skillPicker(skills, "inline");
  picker.filter(prefix);
  return {
    picker,
    complete(): void {
      const name = picker.selected;
      if (!name) return;
      const space = rest.length === suffix.length ? " " : "";
      // Appending a matching suffix keeps the common case a single undo step.
      const replacement = `${bare ? " " : ""}${name}${space}`;
      if (!suffix && replacement.startsWith(prefix))
        editor.insertTextAtCursor(replacement.slice(prefix.length));
      else replaceAtCursor(editor, prefix, suffix, replacement);
    },
  };
}
