import { fractalNoise, lattice } from './rockMesh';
import type { RockType } from './rockTypes';

/** Texels between the places a clump of leaves may stand, each way. */
const SPACING = 5;
/** Scrub stands thickest where the rock is at least the second share as high as the mountain round it, and not below the first. */
const CROWN = [0.4, 0.8];
/** How wide the bushes are that clumps gather in, in texels. */
const PATCH = 15;
/** The least upward facing of the level rock scrub stands on. */
const LEVEL = 0.8;
/** How wide a twig of a tuft is, in radians of its fan. */
const TWIG = 0.33;
/** How wide a strip of a plant may be to count as a sliver, in texels. */
const SLIVER = 6;
/** The light left on the rock in a bush's shadow. */
const SHADOW = 0.58;

/** The rock's drawn image: RGBA colours, and each texel's facing (x east, y up, z south), rows from the top. */
export interface ScrubImage {
  color: Uint8ClampedArray;
  normal: Float32Array;
  width: number;
  height: number;
  /** The place on the map of the image's top left texel, in texels, so bushes keep their place when the image grows. */
  corner: { x: number; y: number };
}

/**
 * Draws low bushes on the level rock along the top of a mountain, thinning out lower down, in the scrub shades of the
 * rock type they stand on: ragged tufts, each a fan of stiff twigs from a dark base to light tips, that merge into
 * bushes with one outline and shadow. `typeAt` gives the type of a texel of rock and null elsewhere, `heightShare` how high a texel lies
 * as a share of the mountain round it, and `growth` the share of the scrub that grows there. Bushes lie only on rock.
 */
export function growScrub({ color, normal, width, height, corner }: ScrubImage, typeAt: (index: number) => RockType | null,
  heightShare: (index: number) => number, growth: (index: number, type: RockType) => number) {
  const shades = new Int8Array(width * height).fill(-1);
  const plants: (RockType | null)[] = [];
  const [firstColumn, firstRow] = [Math.floor(corner.x / SPACING), Math.floor(corner.y / SPACING)];
  // From the back to the front, so nearer clumps stand before farther ones.
  for (let row = firstRow; row * SPACING < corner.y + height; row++)
    for (let column = firstColumn; column * SPACING < corner.x + width; column++) {
      const chance = (purpose: number) => (lattice(column, row, 503 + purpose) + 1) / 2;
      const x = Math.floor((column + chance(0)) * SPACING) - corner.x;
      const y = Math.floor((row + chance(1)) * SPACING) - corner.y;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const type = typeAt(y * width + x);
      if (!type?.scrub || normal[3 * (y * width + x) + 1] < LEVEL) continue;
      const crown = Math.min(1, Math.max(0, (heightShare(y * width + x) - CROWN[0]) / (CROWN[1] - CROWN[0])));
      const thick = fractalNoise((x + corner.x) / PATCH, (y + corner.y) / PATCH, 509, 1) * 0.9 + 0.5 - (1 - type.scrub * crown * (crown && growth(y * width + x, type)));
      // Leaves out the thinnest bushes, which would be a lone clump or two.
      if (thick <= 0.07) continue;
      // Clumps are largest in the middle of a bush.
      const radius = type.scrubSize * Math.min(4.2, 2.3 + 5 * thick + 0.8 * chance(2));
      const reach = Math.ceil(1.6 * radius);
      for (let dy = -reach; dy <= 0; dy++)
        for (let dx = -reach; dx <= reach; dx++) {
          const [across, down] = [x + dx, y + dy];
          if (across < 0 || across >= width || down < 0 || down >= height) continue;
          const index = down * width + across;
          if (!typeAt(index)) continue;
          // Each twig has its own length and shade.
          const angle = Math.atan2(dx, 0.5 - dy);
          const twig = Math.round(angle / TWIG);
          const own = (purpose: number) => (lattice(17 * column + twig, row, 521 + purpose) + 1) / 2;
          const along = Math.hypot(dx, dy) / (radius * (own(0) < 0.4 ? 1.55 : 0.95));
          if (along > 1) continue;
          shades[index] = Math.min(3, Math.max(0, Math.round(3.3 * along - 0.5 + 0.9 * (own(1) - 0.5) - 0.6 * Math.sin(angle))));
          plants[index] = type;
        }
    }

  const covered = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height && shades[y * width + x] >= 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (shades[index] < 0) {
        // The bush's shadow falls on the rock below and to the right, past its outline.
        const shadow = covered(x - 1, y - 2) || covered(x, y - 2) ? SHADOW : covered(x - 2, y - 4) ? (1 + SHADOW) / 2 : 1;
        if (typeAt(index)) for (let axis = 0; axis < 3; axis++) color[4 * index + axis] *= shadow;
        continue;
      }
      color.set(rgb(plants[index]!.scrubRamp[shades[index]]), 4 * index);
      normal.set([0, Math.SQRT1_2, Math.SQRT1_2], 3 * index);
    }
  outlineLeaves(color, width, height, (index) => shades[index] >= 0, (index) => typeAt(index)?.scrubRamp[0] ?? null);
}

/** The texels of `leaves` in connected pieces at most `SLIVER` texels wide and over twice as tall. */
export function slivers(leaves: (index: number) => boolean, width: number, height: number): number[] {
  const seen = new Uint8Array(width * height);
  const found: number[] = [];
  for (let start = 0; start < seen.length; start++) {
    if (seen[start] || !leaves(start)) continue;
    const piece = [start];
    seen[start] = 1;
    let [west, east, south] = [width, 0, 0];
    for (let next = 0; next < piece.length; next++) {
      const index = piece[next];
      const [x, y] = [index % width, Math.floor(index / width)];
      [west, east, south] = [Math.min(west, x), Math.max(east, x), Math.max(south, y)];
      for (const beside of [x > 0 ? index - 1 : -1, x < width - 1 ? index + 1 : -1, index - width, index + width]) {
        if (beside < 0 || beside >= seen.length || seen[beside] || !leaves(beside)) continue;
        seen[beside] = 1;
        piece.push(beside);
      }
    }
    // Rows are searched from the top, so the piece begins at its first texel's row.
    const [wide, tall] = [east - west + 1, south - Math.floor(start / width) + 1];
    if (wide <= SLIVER && tall > 2 * wide) for (const index of piece) found.push(index);
  }
  return found;
}

/** Draws a line one texel wide round all `leaves`, over the rock beside them; `lineAt` gives its colour, null off the rock. */
export function outlineLeaves(color: Uint8ClampedArray, width: number, height: number, leaves: (index: number) => boolean,
  lineAt: (index: number) => string | null) {
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (leaves(index) || !((x > 0 && leaves(index - 1)) || (x < width - 1 && leaves(index + 1))
        || (y > 0 && leaves(index - width)) || (y < height - 1 && leaves(index + width)))) continue;
      const line = lineAt(index);
      if (line) color.set(rgb(line), 4 * index);
    }
}

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
