export type Ink = (text: string) => string;
type Sample = (x: number, y: number) => Ink | undefined;

// Row-major bits for the four block quadrants or eight Braille dots in one cell.
const quadrants = [1, 2, 4, 8];
const dots = [1, 8, 2, 16, 4, 32, 64, 128];

export function blocks(width: number, height: number, solid: boolean, sample: Sample): string[] {
  const bits = solid ? quadrants : dots;
  const pitch = solid ? 2 : 1;
  return Array.from({ length: height }, (_: unknown, row: number): string => {
    let line = "";
    let ink: Ink | undefined;
    let run = "";
    for (let col = 0; col < width; col++) {
      let mask = 0;
      let color: Ink | undefined;
      for (const [i, bit] of bits.entries()) {
        const x = col * 2 + (i % 2) + 0.5;
        const y = row * 4 + ((i >> 1) + 0.5) * pitch;
        const point = sample(x, y);
        if (point) {
          color ??= point;
          mask |= bit;
        }
      }
      // Group runs to avoid one ANSI reset per cell.
      if (color !== ink) {
        line += ink ? ink(run) : run;
        ink = color;
        run = "";
      }
      if (solid) run += " ▘▝▀▖▌▞▛▗▚▐▜▄▙▟█".charAt(mask);
      else run += mask === 0 ? " " : String.fromCharCode(0x2800 + mask);
    }
    return line + (ink ? ink(run) : run);
  });
}
