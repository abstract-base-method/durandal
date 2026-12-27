import { styleText } from "node:util";
import { style } from "../style.ts";
import { blocks, type Ink } from "./blocks.ts";

const shadow = (text: string): string => styleText("black", text);
const light = (text: string): string => text;
const longEnd = 3.25;
const shortEnd = 2.3;

// Local coordinates along the ship's spine, in units of the moon's radius.
function hull(x: number, y: number): Ink | undefined {
  if (x < -longEnd || x > shortEnd) return;
  const edge = Math.abs(y);
  if (x >= 0) {
    if (edge > 0.125) return;
    if (x > 1.8 && x < 1.95 && y > 0.02) return;
    if (x > 2.1) return style.signal;
    return y > 0.07 ? shadow : style.brand;
  }
  if (edge > 0.16) {
    if (x > -2.82 && x < -2.37 && y < 0 && y > -0.25) return style.dim;
    if (x > -2.66 && x < -2.61 && y > -0.44 && y < 0) return style.signal;
    return;
  }
  if (x < -2.95 && y > 0.06) return;
  if (y > 0.1) return shadow;
  if (y < -0.12) return style.brand;
  if (x < -3.13) return style.signal;
  if (x > -2.6 && x < -2.05 && y > -0.05 && y < 0.06) return style.dim;
  return style.brand;
}

function deimos(
  x: number,
  y: number,
  tilt: number,
  grain: number,
  solid: boolean,
): Ink | undefined {
  const radius = Math.hypot(x, y);
  if (radius > 1 || (x > 0 && Math.abs(y) < 0.24 * tilt)) return;
  // The oblique opening becomes circular as the moon turns face-on.
  const rim = Math.hypot((x - 0.32 * (1 - tilt)) * (1.7 - 0.7 * tilt), y);
  if (rim < 0.38 + 0.12 * tilt) return;
  if (solid) return style.brand;
  if (rim < 0.84) {
    if (rim > 0.79) return;
    if (rim > 0.64) return grain > 0.52 ? style.heading : undefined;
    if (rim > 0.57) return;
    return rim < 0.46 ? light : style.accent;
  }
  if (Math.abs(y + 0.6 + x * 0.21) < 0.06 + grain * 0.085 && radius < 0.96) return;
  const sun = -0.6 * x - 0.84 * y - 0.48 * Math.sqrt(1 - radius * radius);
  if (sun > 0.78) return light;
  if (radius > 0.96) return style.accent;
  if (sun + grain < 0.3) return;
  if (sun > 0.4) return style.accent;
  return sun > 0 ? style.heading : shadow;
}

function ease(start: number, end: number, time: number): number {
  const t = Math.max(0, Math.min(1, (time - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

export function emblem(width: number, height: number, progress: number): string[] {
  const roll = ease(0.11, 0.71, progress);
  const angle = 0.28 + (Math.PI / 2 - 0.28) * roll;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const tilt = ease(0.22, 0.73, progress);

  // Rotate around the midpoint of the projected spine. Both tips stay in view
  // as the long end swings down and the moon turns face-on.
  const projection = 1 - 0.2 * tilt;
  const half = ((longEnd + shortEnd) * projection) / 2;
  const offset = ((longEnd - shortEnd) * projection) / 2;
  const horizontal = Math.hypot(half * cos, sin) / width;
  const vertical = Math.hypot(half * sin, cos) / (height * 2);
  // A smooth maximum avoids a sudden change of zoom at the viewport diagonal.
  const radius = 0.96 / (horizontal ** 4 + vertical ** 4) ** 0.25;
  const thickness = Math.min(1, radius / 5);
  const solid = progress >= 0.78;
  const scan = width * progress * 16;
  return blocks(width, height, solid, (col: number, row: number): Ink | undefined => {
    const dx = (col - width) / radius;
    const dy = (row - height * 2) / radius;
    const x = dx * cos - dy * sin - offset;
    const y = dy * cos + dx * sin;
    const ship =
      x < -0.2 * (1 - tilt) || x > 0.94 ? hull(x / projection, y * thickness) : undefined;
    // Use the same hull and opening on both sides of the color cut.
    if (solid) return ship ? style.signal : deimos(-x, y, tilt, 0, true);
    const noise = Math.sin(col * 31.73 + row * 17.15) * 4192;
    const grain = noise - Math.floor(noise);
    const color = ship ?? deimos(-x, y, tilt, grain, false);
    if (!color) return grain > 0.997 + 0.003 * tilt ? style.dim : undefined;
    const distance = col + dy * 3 - scan;
    if (distance > 0 && (col + row) % 3 === 0) return;
    if (distance <= 0 && distance > -4) return style.accent;
    return color;
  });
}
