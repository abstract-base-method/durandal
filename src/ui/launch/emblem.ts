import { style } from "../style.ts";

// A split orbit around a sword. Terminal cells are roughly twice as tall as wide.
export function emblem(height: number, progress: number): string[] {
  const radius = height - 1;
  const sweep = Math.min(1, progress * 1.55);
  const pommel = Math.round(radius * 0.24);
  const guardRow = Math.round(radius * 0.42);
  const rows: string[] = [];
  for (let row = 0; row < height; row++) {
    const y = (row * 2) / radius - 1;
    let line = "";
    for (let col = -radius; col <= radius; col++) {
      const x = col / radius;
      const distance = Math.hypot(x, y);
      const edge = Math.hypot(x, y + 0.12);
      const phase = Math.atan2(Math.abs(x), -y) / Math.PI;
      const blade = row >= pommel && col === 0;
      const guard = row === guardRow && Math.abs(x) <= 0.34;
      if ((blade || guard) && progress > 0.23 && y <= progress * 2.4 - 1.08) {
        const glyph = guard
          ? col === 0
            ? "+"
            : "="
          : row === radius
            ? "V"
            : row === pommel
              ? "o"
              : "|";
        line += style.brand(style.bold(glyph));
      } else if (
        distance <= 1.01 &&
        edge > 0.66 &&
        (y < 0 || Math.abs(x) > 0.17) &&
        Math.abs(y) > 0.045
      ) {
        const glyph = distance > 0.935 || edge < 0.725 ? "+" : "#";
        if (phase > sweep) line += style.rule(".");
        else if (phase > sweep - 0.1 && sweep < 1) line += style.accent("@");
        else line += style.success(glyph);
      } else if (Math.abs(y) <= 0.045 && Math.abs(x) > 0.46) {
        line += style.heading(Math.abs(col) === radius ? "+" : "-");
      } else line += " ";
    }
    rows.push(line);
  }
  return rows;
}
