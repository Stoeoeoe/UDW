import type { MapRelief } from '../types/schema';
import { tileLevels } from './reliefCells';
import { groundCellLevel } from './cliffLine';
import { CELLS_PER_TILE } from './groundWeights';
import { heightAt } from './islandRelief';

/** Rock heights count in texels: one tile, and one level of cliff, is this many. Unity's terrain uses the same unit. */
export const TEXELS_PER_TILE = 16;
/** The highest rock may stand, in texels from level 0: 32 levels. */
export const MAX_ROCK_HEIGHT = 32 * TEXELS_PER_TILE;

const ROCK_BRUSHES: ReadonlySet<string> = new Set([
  'elevationMountain',
  'elevationFlatten',
  'elevationSetLevel',
  'elevationSmooth',
  'elevationVegetation',
]);

/** Whether the tool is one of the brushes that shape rock while they are held. */
export function isRockBrush(tool: string): boolean {
  return ROCK_BRUSHES.has(tool);
}

/** Stored form of a relief's rock heights: the cells' heights as [value, run, value, run, ...] runs. */
export interface WireRockHeights {
  cellsPerTile: typeof CELLS_PER_TILE;
  rle: number[];
}

/** Rock heights in their stored form. */
export function encodeRockHeights(heights: readonly number[]): WireRockHeights {
  const rle: number[] = [];
  for (const height of heights) {
    if (rle.length > 0 && rle[rle.length - 2] === height) rle[rle.length - 1]++;
    else rle.push(height, 1);
  }
  return { cellsPerTile: CELLS_PER_TILE, rle };
}

/**
 * Restores stored rock heights: one whole number of texels from 0 to `MAX_ROCK_HEIGHT` per cell, at 4×4 cells per tile,
 * row-major from the map's north-west corner like the ground weights.
 */
export function decodeRockHeights(wire: WireRockHeights, width: number, height: number, mapId: string): number[] {
  if (wire.cellsPerTile !== CELLS_PER_TILE)
    throw new Error(`Map '${mapId}' has rock heights at ${wire.cellsPerTile} cells per tile, not ${CELLS_PER_TILE}.`);
  const heights: number[] = [];
  for (let i = 0; i < wire.rle.length; i += 2) for (let run = 0; run < wire.rle[i + 1]; run++) heights.push(wire.rle[i]);
  const cellCount = width * height * CELLS_PER_TILE ** 2;
  if (heights.length !== cellCount)
    throw new Error(`Map '${mapId}' has ${heights.length} rock heights, not ${cellCount}.`);
  const wrong = heights.findIndex((value) => !Number.isInteger(value) || value < 0 || value > MAX_ROCK_HEIGHT);
  if (wrong >= 0) {
    const cellsWide = width * CELLS_PER_TILE;
    throw new Error(
      `Map '${mapId}' has rock height ${heights[wrong]} at cell ${wrong % cellsWide},${Math.floor(wrong / cellsWide)}; ` +
        `heights are whole texels from 0 to ${MAX_ROCK_HEIGHT}.`,
    );
  }
  return heights;
}

/** Stored form of a relief's rock types: each cell's as [value, run, ...] runs, 0 for none, else `ids[value - 1]`. */
export interface WireRockTypes {
  cellsPerTile: typeof CELLS_PER_TILE;
  ids: string[];
  rle: number[];
}

/** Rock types in their stored form. */
export function encodeRockTypes(types: readonly string[]): WireRockTypes {
  const ids = [...new Set(types.filter(Boolean))];
  const rle: number[] = [];
  for (const type of types) {
    const value = type ? ids.indexOf(type) + 1 : 0;
    if (rle.length > 0 && rle[rle.length - 2] === value) rle[rle.length - 1]++;
    else rle.push(value, 1);
  }
  return { cellsPerTile: CELLS_PER_TILE, ids, rle };
}

/** Restores stored types as ids, '' for none. */
export function decodeTypeCells(wire: WireRockTypes, mapId: string): string[] {
  if (wire.cellsPerTile !== CELLS_PER_TILE)
    throw new Error(`Map '${mapId}' has rock types at ${wire.cellsPerTile} cells per tile, not ${CELLS_PER_TILE}.`);
  const wrongId = wire.ids.find((id, index) => typeof id !== 'string' || !id.includes(':') || wire.ids.indexOf(id) !== index);
  if (wrongId !== undefined) throw new Error(`Map '${mapId}' lists rock type '${wrongId}': ids are namespaced and listed once.`);
  const types: string[] = [];
  for (let i = 0; i < wire.rle.length; i += 2) {
    const value = wire.rle[i];
    if (!Number.isInteger(value) || value < 0 || value > wire.ids.length)
      throw new Error(`Map '${mapId}' has rock type ${value}, not one of its ${wire.ids.length} listed types.`);
    for (let run = 0; run < wire.rle[i + 1]; run++) types.push(value ? wire.ids[value - 1] : '');
  }
  return types;
}

/** Restores stored rock types: a namespaced id on every cell with a rock height, none elsewhere. */
export function decodeRockTypes(wire: WireRockTypes, heights: readonly number[], mapId: string): string[] {
  const types = decodeTypeCells(wire, mapId);
  if (types.length !== heights.length)
    throw new Error(`Map '${mapId}' has ${types.length} rock types, not ${heights.length}.`);
  const wrong = types.findIndex((type, index) => !type !== !heights[index]);
  if (wrong >= 0)
    throw new Error(`Map '${mapId}' has ${types[wrong] ? 'a rock type' : 'no rock type'} at cell ${wrong} `
      + `with rock height ${heights[wrong]}; every cell with rock has one, others none.`);
  return types;
}

/**
 * Each cell's ground top in texels, row-major from the north-west like the rock heights: its tile's height at the
 * cell's centre, ramps included. Sea counts as 0, so rock raised there stands from the sea floor's surface.
 */
export function groundTexels(relief: MapRelief, width: number, height: number): Float32Array {
  const cellsWide = width * CELLS_PER_TILE;
  const cellsHigh = height * CELLS_PER_TILE;
  const ground = new Float32Array(cellsWide * cellsHigh);
  const levels = tileLevels(relief, width);
  for (let cy = 0; cy < cellsHigh; cy++)
    for (let cx = 0; cx < cellsWide; cx++) {
      const tile = (height - 1 - Math.floor(cy / CELLS_PER_TILE)) * width + Math.floor(cx / CELLS_PER_TILE);
      if (levels[tile] < 0) continue;
      const x = ((cx % CELLS_PER_TILE) + 0.5) / CELLS_PER_TILE;
      const y = 1 - ((cy % CELLS_PER_TILE) + 0.5) / CELLS_PER_TILE;
      // Off the ramps the ground is where the cliff lines put it.
      const top = relief.slopes[tile] ? heightAt(levels, relief.slopes, tile, x, y)
        : groundCellLevel(width, height, relief, cx, cellsHigh - 1 - cy);
      ground[cy * cellsWide + cx] = Math.max(top, 0) * TEXELS_PER_TILE;
    }
  return ground;
}

/** Stored form of a relief's rock vegetation mask: 0 cleared, 1 natural, 2 lush as [value, run, ...] runs. */
export interface WireRockVegetation {
  cellsPerTile: typeof CELLS_PER_TILE;
  rle: number[];
}

export function encodeRockVegetation(values: readonly number[]): WireRockVegetation {
  const rle: number[] = [];
  for (const value of values) {
    if (rle.length > 0 && rle[rle.length - 2] === value) rle[rle.length - 1]++;
    else rle.push(value, 1);
  }
  return { cellsPerTile: CELLS_PER_TILE, rle };
}

export function decodeRockVegetation(wire: WireRockVegetation, width: number, height: number, mapId: string): number[] {
  if (wire.cellsPerTile !== CELLS_PER_TILE)
    throw new Error(`Map '${mapId}' has rock vegetation at ${wire.cellsPerTile} cells per tile, not ${CELLS_PER_TILE}.`);
  const values: number[] = [];
  for (let i = 0; i < wire.rle.length; i += 2) {
    const value = wire.rle[i];
    if (value !== 0 && value !== 1 && value !== 2)
      throw new Error(`Map '${mapId}' has invalid rock vegetation value ${value}; expected 0, 1, or 2.`);
    for (let run = 0; run < wire.rle[i + 1]; run++) values.push(value);
  }
  const cellCount = width * height * CELLS_PER_TILE ** 2;
  if (values.length !== cellCount)
    throw new Error(`Map '${mapId}' has ${values.length} rock vegetation cells, not ${cellCount}.`);
  return values;
}

/** Paints `value` (0 cleared, 1 natural, 2 lush) onto every cell inside `brush`. Returns whether any cell changed. */
export function brushRockVegetation(
  values: number[],
  _rockHeights: readonly number[],
  _ground: Float32Array,
  cellsWide: number,
  brush: RockBrush,
  value: 0 | 1 | 2,
): boolean {
  const cellsHigh = values.length / cellsWide;
  const minX = Math.max(0, Math.floor(brush.centre.x - brush.radius));
  const maxX = Math.min(cellsWide - 1, Math.floor(brush.centre.x + brush.radius));
  const minY = Math.max(0, Math.floor(brush.centre.y - brush.radius));
  const maxY = Math.min(cellsHigh - 1, Math.floor(brush.centre.y + brush.radius));
  let changed = false;
  for (let cy = minY; cy <= maxY; cy++) {
    for (let cx = minX; cx <= maxX; cx++) {
      if (Math.hypot(cx + 0.5 - brush.centre.x, cy + 0.5 - brush.centre.y) > brush.radius) continue;
      const index = cy * cellsWide + cx;
      if (values[index] !== value) {
        values[index] = value;
        changed = true;
      }
    }
  }
  return changed;
}

/** Where a rock brush works: its middle in cells from the north-west, its radius in cells, and the share of it at full reach (0 to below 1). */
export interface RockBrush {
  centre: { x: number; y: number };
  radius: number;
  hardness: number;
}

/** Visits every cell under the brush with how strongly it reaches it, from 1 at the middle to 0 at the radius. */
function underBrush(cells: number, cellsWide: number, { centre, radius, hardness }: RockBrush,
  visit: (index: number, reach: number, cx: number, cy: number) => void) {
  const cellsHigh = cells / cellsWide;
  const inner = radius * hardness;
  for (let cy = Math.max(0, Math.floor(centre.y - radius)); cy <= Math.min(cellsHigh - 1, Math.ceil(centre.y + radius)); cy++)
    for (let cx = Math.max(0, Math.floor(centre.x - radius)); cx <= Math.min(cellsWide - 1, Math.ceil(centre.x + radius)); cx++) {
      const distance = Math.hypot(cx + 0.5 - centre.x, cy + 0.5 - centre.y);
      if (distance >= radius) continue;
      const t = distance <= inner ? 1 : (radius - distance) / (radius - inner);
      visit(cy * cellsWide + cx, t * t * (3 - 2 * t), cx, cy);
    }
}

/**
 * One step of the Mountain brush on exact (unrounded) rock heights. `amount` texels are added at full reach (taken away
 * when negative), fading to none at the radius. Raised rock starts from the ground's top; rock lowered to the
 * ground or below is gone. Raising stamps `type` into `types`, the stored types, on cells it raises to at least a
 * stored texel, across the brush's stronger half or where they had none, so a soft rim does not repaint a neighbour.
 * Returns whether a type changed.
 */
export function brushRockHeights(
  exact: Float32Array,
  ground: Float32Array,
  cellsWide: number,
  brush: RockBrush,
  amount: number,
  types: string[],
  type: string,
): boolean {
  let changed = false;
  underBrush(exact.length, cellsWide, brush, (index, reach) => {
    if (amount > 0) {
      exact[index] = Math.min(MAX_ROCK_HEIGHT, Math.max(exact[index], ground[index]) + amount * reach);
      if (exact[index] >= 0.5 && types[index] !== type && (reach >= 0.5 || !types[index])) {
        types[index] = type;
        changed = true;
      }
    } else if (exact[index] > ground[index]) {
      const lowered = exact[index] + amount * reach;
      exact[index] = lowered > ground[index] ? lowered : 0;
    }
  });
  return changed;
}

/**
 * Brings rock under the brush up or down to `target` texels, by at most `amount` at full reach. Rock brought to the
 * ground or below is gone. With a `type`, bare ground below the target is raised too, as rock of that type; rock
 * already there keeps its own.
 */
export function levelRockHeights(
  exact: Float32Array,
  ground: Float32Array,
  cellsWide: number,
  brush: RockBrush,
  amount: number,
  target: number,
  types: string[],
  type: string | null,
) {
  underBrush(exact.length, cellsWide, brush, (index, reach) => {
    const isRock = exact[index] > ground[index];
    if (!isRock && (type === null || target <= ground[index])) return;
    const from = Math.max(exact[index], ground[index]);
    const height = from + Math.max(-amount * reach, Math.min(amount * reach, target - from));
    exact[index] = height > ground[index] ? height : 0;
    if (type !== null && !types[index] && exact[index] >= 0.5) types[index] = type;
  });
}

/** Cells each way whose rock a smoothed cell is averaged over. */
const SMOOTH_REACH = 2;

/**
 * Moves rock under the brush towards the average of the rock around it, by `share` (0 to 1) at full reach. Bare ground
 * does not count, so the rock keeps its outline and its cliffs at the edge.
 */
export function smoothRockHeights(exact: Float32Array, ground: Float32Array, cellsWide: number, brush: RockBrush, share: number) {
  const before = exact.slice();
  const cellsHigh = exact.length / cellsWide;
  underBrush(exact.length, cellsWide, brush, (index, reach, cx, cy) => {
    if (before[index] <= ground[index]) return;
    let [sum, count] = [0, 0];
    for (let y = Math.max(0, cy - SMOOTH_REACH); y <= Math.min(cellsHigh - 1, cy + SMOOTH_REACH); y++)
      for (let x = Math.max(0, cx - SMOOTH_REACH); x <= Math.min(cellsWide - 1, cx + SMOOTH_REACH); x++) {
        const near = y * cellsWide + x;
        if (before[near] <= ground[near]) continue;
        sum += before[near];
        count++;
      }
    const height = before[index] + (sum / count - before[index]) * share * reach;
    exact[index] = height > ground[index] ? height : 0;
  });
}

/** Writes exact rock heights as whole texels, clearing the type of cells left without rock; whether a height changed. */
export function storeRockHeights(exact: Float32Array, heights: number[], types: string[]): boolean {
  let changed = false;
  for (let index = 0; index < exact.length; index++) {
    const value = Math.round(exact[index]);
    if (value === heights[index]) continue;
    heights[index] = value;
    if (!value) types[index] = '';
    changed = true;
  }
  return changed;
}
