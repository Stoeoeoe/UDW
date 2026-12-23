import type { RockType } from './rockTypes';

/** Texels per tile, in the art and in the bake. */
export const ROCK_TEXELS = 16;
/** Values per rock in `StandingRocks.data`. */
export const ROCK_VALUES = 12;
/** How far a rock on a mountain's rim rises over it, in tiles, at least and at most. */
const RIM_RISE = [0.15, 0.6];
/** A gentle top's rocks stand where the mountain falls by this much, in tiles, within `RIM_REACH` tiles. */
const RIM_FALL = 0.7;
const RIM_REACH = 0.5;
/** How far to each side the mountain's facing is measured for a rock, in tiles, so its ledges do not show in it. */
const FACING_REACH = 0.75;
/** Rocks stand only where the mountain rises at least this much over the ground, in tiles: the art leaves out what is lower. */
const LOWEST = 0.2;
/** The foot of a rock on a face: below everything. */
const ON_FACE = -1e6;
/** The share of the places along a rim where a rock stands. */
const RIM_SHARE = 0.75;
/** The share of the places on gentle rock too narrow to show the ground where a rock stands. */
const GENTLE_SHARE = 0.85;
/** The share of rocks that are very large, and that are slim; the rest are of middling size. */
const LARGE_SHARE = 0.14;
const SLIM_SHARE = 0.3;
/**
 * Rubble: how large its places are beside its rock type's, how high up the mountain it lies and how near the mountain's
 * edge, in tiles, and its share of those places.
 */
const RUBBLE_SIZE = 0.42;
const RUBBLE_HEIGHT = 1;
const RUBBLE_REACH = 0.4;
const RUBBLE_SHARE = 0.8;
/** Plants grow fully on mountains at least the second height over the ground, in tiles, and thin out down to the first. */
const PLANTS_FULL = [0.75, 3];
/** How large the places of the rocks that fill where the main ones leave the mountain bare are, beside the main ones'. */
const FILL_SIZE = 0.75;

/**
 * The rocks one rock type's faces are made of, on a grid over the screen as the game camera sees it (across, and up as
 * north plus height), one place per cell of the type's rock width and height. Each has `ROCK_VALUES` numbers, in
 * texels: its middle across, its top's place up the screen, half its width (0 where no rock stands), the place up the
 * screen it stands at, by which nearer rocks stand before farther ones, and the lowest places up the screen its west
 * and east halves reach (far below for a rock on a face, which ends where nearer ones hide it), then the way the mountain
 * faces there (east and south), then how far its top rises over the ground it stands above, how
 * much of its plants grow on its mountain (`plantGrowth`), and two unused. Rocks behind a gentle top's edge only fill the face below it: they raise nothing, and the top hides
 * theirs.
 */
export interface StandingRocks {
  /** A cell's width and height, in tiles. */
  width: number;
  height: number;
  columns: number;
  rows: number;
  /** The screen row of the first row of cells. */
  firstRow: number;
  data: Float32Array;
}

/** The rock surface's grid as `standRocks` reads and raises it; see `RockSurface`. */
export interface RaisedGrid {
  grid: number;
  columns: number;
  rows: number;
  /** The rock's type count and this type's place among them, for `weights`. */
  types: number;
  type: number;
  faces: Float32Array;
  isRock: Uint8Array;
  layered: Float32Array;
  broadTop: Uint8Array;
  weights: Float32Array;
  heights: Float32Array;
  above: Float32Array;
  /** `above` before any rock was stood on the surface. */
  aboveBefore: Float32Array;
  rock: Uint8Array;
  standing: Uint8Array;
  /** How high the mountain each point is part of rises; see `RockSurface`. */
  mountains: Float32Array;
}

/** The share of a rock type's plants and scrub that grows on a mountain rising `height` tiles over the ground. */
export function plantGrowth(type: RockType, height: number): number {
  const t = Math.min(1, Math.max(0, (height - PLANTS_FULL[0]) / (PLANTS_FULL[1] - PLANTS_FULL[0])));
  return type.smallRockPlants + (1 - type.smallRockPlants) * t;
}

/** How deep a rock's cap is, in texels each way from its middle; the art draws the same (`capDepth`). */
const capDepth = (halfWidth: number) => Math.min(0.4 * halfWidth, 7);

/**
 * Whether a rock covers a place on the screen, in texels, as the art draws it (`findRock`), its corners left out, down to
 * `reach` of its cells' heights below its top.
 */
function covers({ data, columns, rows, width, height, firstRow }: StandingRocks, x: number, up: number, reach: number): boolean {
  // Only the cells whose rocks can reach there: a rock stands within its cell's column, less than two cells wide to each
  // side, and its top within a cell below its row or a little above it.
  const column = Math.floor(x / ROCK_TEXELS / width);
  const row = Math.floor(up / ROCK_TEXELS / height) - firstRow;
  const above = Math.ceil(RIM_RISE[1] / height) + 2;
  for (let r = Math.max(0, row - above); r <= Math.min(rows - 1, row + reach + 2); r++)
    for (let c = Math.max(0, column - 2); c <= Math.min(columns - 1, column + 4); c++) {
      const at = (r * columns + c) * ROCK_VALUES;
      const top = data[at + 1];
      if (Math.abs(x - data[at]) < 0.85 * data[at + 2] && up < top && up > top - reach * height * ROCK_TEXELS) return true;
    }
  return false;
}

/**
 * Stands a rock type's rocks on the mountain's faces and along its rims, and raises the surface's heights to them.
 * `random` gives a number from 0 to 1 for a cell and a purpose. `faces` and `isRock` are the surface before any rock
 * was stood on it. `kind` says which rocks: the type's main ones, ones that fill where those leave the mountain bare, or
 * small rubble along the mountain's foot and in what is still bare. `before` holds the kinds already standing.
 */
export function standRocks(type: RockType, kind: 'main' | 'rubble' | 'fill', before: StandingRocks[], surface: RaisedGrid,
  random: (column: number, row: number, purpose: number) => number): StandingRocks {
  const { grid, columns: across, rows: north, faces, isRock, layered, weights } = surface;
  const rubble = kind !== 'main';
  const width = type.blockWidth * (kind === 'rubble' ? RUBBLE_SIZE : kind === 'fill' ? FILL_SIZE : 1);
  const cellHeight = kind === 'rubble' ? width : type.blockHeight * (kind === 'fill' ? FILL_SIZE : 1);
  let highest = 0;
  for (const height of faces) highest = Math.max(highest, height);
  const columns = Math.ceil((across - 1) / grid / width) + 2;
  const firstRow = -2;
  const rows = Math.ceil(((north - 1) / grid + highest) / cellHeight) - firstRow + 2;
  const data = new Float32Array(columns * rows * ROCK_VALUES);
  const point = (x: number, y: number) =>
    Math.min(Math.max(Math.round(y * grid), 0), north - 1) * across + Math.min(Math.max(Math.round(x * grid), 0), across - 1);
  const top = (north - 1) / grid;
  // How far north the camera first meets the surface at a place on the screen, or -1 where it never does.
  // Each grid column is climbed once: the highest place on the screen its surface reaches up to each texel north, which
  // only rises, so a place is found by halving.
  const steps = Math.floor(top * ROCK_TEXELS) + 1;
  const climbs = new Map<number, Float64Array>();
  const climbed = (x: number) => {
    const column = Math.min(Math.max(Math.round(x * grid), 0), across - 1);
    let climb = climbs.get(column);
    if (climb) return climb;
    climbs.set(column, climb = new Float64Array(steps));
    let reached = -Infinity;
    for (let step = 0; step < steps; step++) climb[step] = reached = Math.max(reached, faces[point(x, step / ROCK_TEXELS)] + step / ROCK_TEXELS);
    return climb;
  };
  const meets = (x: number, up: number) => {
    const climb = climbed(x);
    if (climb[steps - 1] < up) return -1;
    let [from, to] = [0, steps - 1];
    while (from < to) {
      const middle = (from + to) >> 1;
      if (climb[middle] >= up) to = middle;
      else from = middle + 1;
    }
    return from / ROCK_TEXELS;
  };
  // The larger filling rocks also break up a tall rock's long side, which would look like a flat slab.
  const reach = kind === 'fill' ? 2 : 3;
  // Whether the mountain shows at a place on the screen and no rock standing already covers it.
  const bare = (x: number, up: number) => {
    const y = meets(x, up);
    return y >= 0 && isRock[point(x, y)] === 1 && !before.some((rocks) => covers(rocks, x * ROCK_TEXELS, up * ROCK_TEXELS, reach));
  };
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const cell = row + firstRow;
      const chance = (purpose: number) => random(column, cell, purpose);
      const x = (column - 1 + (cell & 1) * 0.5 + 0.15 + 0.5 * chance(0)) * width;
      if (x < 0 || x > (across - 1) / grid) continue;
      const place = (cell + 0.9 * chance(1)) * cellHeight;
      const size = chance(5);
      const large = !rubble && size < LARGE_SHARE;
      const halfWidth = width * (large ? 1 + 0.4 * chance(2) : !rubble && size > 1 - SLIM_SHARE ? 0.32 + 0.12 * chance(2)
        : 0.45 + 0.35 * chance(2));
      const rimRise = RIM_RISE[0] + (RIM_RISE[1] - RIM_RISE[0]) * (large ? 1 : chance(3));
      // Where the rock stands: on the surface at its place, or, with nothing but ground behind it, on the crest below.
      let stands = place;
      let y = meets(x, stands);
      while (stands > place - cellHeight && (y < 0 || !isRock[point(x, y)])) y = meets(x, stands -= 1 / ROCK_TEXELS);
      if (y < 0 || !isRock[point(x, y)] || weights[point(x, y) * surface.types + surface.type] < 0.2) continue;
      const fills = rubble && (kind === 'fill' ? [0, -0.7, 0.7] : [0]).some((side) => bare(x + side * halfWidth, stands))
        && !covers({ width, height: cellHeight, columns, rows, firstRow, data }, x * ROCK_TEXELS, stands * ROCK_TEXELS, reach);
      if (kind === 'fill' && !fills) continue;
      const depth = (2 * capDepth(halfWidth * ROCK_TEXELS)) / ROCK_TEXELS;
      if (kind === 'rubble' && !fills && (surface.aboveBefore[point(x, y)] > RUBBLE_HEIGHT || chance(4) > RUBBLE_SHARE
        || [[RUBBLE_REACH, 0], [-RUBBLE_REACH, 0], [0, -RUBBLE_REACH]].every(([dx, dy]) => isRock[point(x + dx, y + dy)]))) continue;
      if (surface.aboveBefore[point(x, y)] < LOWEST) continue;
      const height = stands - y;
      const onTop = !rubble && layered[point(x, y)] < 0.3;
      const rim = onTop && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) =>
        faces[point(x + dx * RIM_REACH, y + dy * RIM_REACH)] < height - RIM_FALL);
      // Very large rocks would crowd the top, so they stand only on faces.
      const gentle = onTop && !surface.broadTop[point(x, y)];
      const onRim = !large && (rim || gentle) && chance(4) < (gentle ? GENTLE_SHARE : RIM_SHARE);
      const rise = onRim || (stands < place && !onTop) ? rimRise : rubble ? 0.3 * chance(3) : 0;
      const front = y - (onTop ? depth : depth / 2);
      const foot = (side: number) => onRim ? (faces[point(x + side * halfWidth, front)] + front) * ROCK_TEXELS : ON_FACE;
      const slope = (dx: number, dy: number) =>
        (faces[point(x + dx, y + dy)] - faces[point(x - dx, y - dy)]) / (2 * Math.hypot(dx, dy));
      const [east, southward] = [-slope(FACING_REACH, 0), slope(0, FACING_REACH)];
      const steepness = Math.hypot(east, southward, 1);
      data.set([x * ROCK_TEXELS, (stands + rise) * ROCK_TEXELS, halfWidth * ROCK_TEXELS, stands * ROCK_TEXELS,
        foot(-0.8), foot(0.8), east / steepness, southward / steepness, surface.aboveBefore[point(x, y)] + rise,
        plantGrowth(type, surface.mountains[point(x, y)])], (row * columns + column) * ROCK_VALUES);
      if (onTop && !onRim) continue;

      // Its footprint is rounded to the front.
      const anchor = point(x, y);
      for (let r = Math.max(0, Math.round(front * grid)); r <= Math.min(north - 1, Math.round(y * grid)); r++)
        for (let c = Math.max(0, Math.ceil((x - halfWidth) * grid)); c <= Math.min(across - 1, Math.floor((x + halfWidth) * grid)); c++) {
          const index = r * across + c;
          const side = (c / grid - x) / halfWidth;
          if (r / grid < y - (y - front) * Math.sqrt(1 - Math.min(1, side * side)) - 0.5 / grid) continue;
          const raised = height + rise;
          if (raised <= surface.heights[index]) continue;
          surface.above[index] += raised - surface.heights[index];
          surface.heights[index] = raised;
          surface.standing[index] = isRock[index] ? 1 : 2;
          surface.broadTop[index] = 0;
          if (surface.rock[index]) continue;
          surface.rock[index] = 1;
          for (let t = 0; t < surface.types; t++) weights[index * surface.types + t] = weights[anchor * surface.types + t];
        }
    }
  return { width, height: cellHeight, columns, rows, firstRow, data };
}
