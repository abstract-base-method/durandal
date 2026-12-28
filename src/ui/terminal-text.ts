/** Render invisible Unicode and terminal controls as visible escape sequences. */
export function escapeTerminalText(text: string, preserveNewlines: boolean = false): string {
  let result = "";
  for (const character of text) {
    const point = character.codePointAt(0);
    if (point === undefined) continue;
    if (preserveNewlines && character === "\n") {
      result += character;
      continue;
    }
    if (
      point <= 0x1f ||
      (point >= 0x7f && point <= 0x9f) ||
      (point >= 0xd800 && point <= 0xdfff) ||
      (character !== " " &&
        /[\p{Cf}\p{Z}\p{Mn}\p{Me}\p{Default_Ignorable_Code_Point}\u2800]/u.test(character))
    ) {
      result +=
        point <= 0xffff
          ? `\\u${point.toString(16).padStart(4, "0")}`
          : `\\u{${point.toString(16)}}`;
    } else result += character;
  }
  return result;
}
