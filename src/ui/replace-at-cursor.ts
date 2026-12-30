import type { Editor } from "@earendil-works/pi-tui";

export type Editable = Pick<Editor, "handleInput" | "insertTextAtCursor">;

const graphemes = new Intl.Segmenter();

// Use editor operations to keep the caret, paste markers and surrounding draft in place.
export function replaceAtCursor(
  editor: Editable,
  prefix: string,
  suffix: string,
  text: string,
): void {
  const before = Array.from(graphemes.segment(prefix)).length;
  const after = Array.from(graphemes.segment(suffix)).length;
  for (let i = 0; i < before; i++) editor.handleInput("\x7f");
  for (let i = 0; i < after; i++) editor.handleInput("\x1b[3~");
  editor.insertTextAtCursor(text);
}
