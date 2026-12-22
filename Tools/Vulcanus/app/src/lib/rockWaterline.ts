import { fractalNoise, lattice } from './rockMesh';
import type { RockType } from './rockTypes';

/** The most a rock may face up where the sea wets it: its faces, not its caps. */
const FACE = 0.8;
/** The light left on the rock just over the water, on its way to the band's own colour. */
const WET = 0.62;

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

/** The rock's drawn image, rows from the top, as for `growScrub`. */
export interface WaterlineImage {
  color: Uint8ClampedArray;
  normal: Float32Array;
  width: number;
  height: number;
  corner: { x: number; y: number };
}

/**
 * Draws where the sea has wet a rock: a dark band up its faces from the water, uneven along the top, and over it a thin,
 * broken pale line of dried salt. `sunken` tells the texels under the sea, `typeAt` gives the type of a texel of rock over it and null elsewhere.
 */
export function drawWaterline({ color, normal, width, height, corner }: WaterlineImage, sunken: (index: number) => boolean,
  typeAt: (index: number) => RockType | null) {
  for (let x = 0; x < width; x++)
    for (let y = 1; y < height; y++) {
      if (!sunken(y * width + x)) continue;
      const type = typeAt((y - 1) * width + x);
      if (!type?.waterline) continue;
      const [across, down] = [x + corner.x, y + corner.y];
      const band = Math.max(1, Math.round(type.waterline * (1 + 0.45 * fractalNoise(across / 7, down / 24, 601, 2))));
      const salted = lattice(across >> 2, down >> 4, 607) > -0.35;
      const wet = rgb(type.waterlineColor);
      const salt = rgb(type.ramp[4]);
      for (let up = 1; up <= band + 1 && y - up >= 0; up++) {
        const index = (y - up) * width + x;
        if (!typeAt(index) || normal[3 * index + 1] > FACE) break;
        for (let axis = 0; axis < 3; axis++) {
          const at = 4 * index + axis;
          // Darkest at the water, in two steps.
          if (up <= band) color[at] = (color[at] * WET) * (up <= band / 2 ? 0.35 : 0.65) + wet[axis] * (up <= band / 2 ? 0.65 : 0.35);
          else if (salted) color[at] += (salt[axis] - color[at]) * type.saltLine;
        }
      }
    }
}
