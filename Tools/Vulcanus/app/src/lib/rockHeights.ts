import type { MapRelief } from '../types/schema';
import { CELLS_PER_TILE } from './groundWeights';
import { heightAt } from './islandRelief';

/** Rock heights count in texels: one tile, and one level of cliff, is this many. Unity's terrain uses the same unit. */
export const TEXELS_PER_TILE = 16;
/** The highest rock may stand, in texels from level 0: 32 levels. */
export const MAX_ROCK_HEIGHT = 32 * TEXELS_PER_TILE;

/** Stored form of a relief's rock heights: the cells' heights as [value, run, value, run, ...] runs. */
export interface WireRockHeights {
  cellsPerTile: number;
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

/**
 * Each cell's ground top in texels, row-major from the north-west like the rock heights: its tile's height at the
 * cell's centre, ramps included. Sea counts as 0, so rock raised there stands from the sea floor's surface.
 */
export function groundTexels(relief: MapRelief, width: number, height: number): Float32Array {
  const cellsWide = width * CELLS_PER_TILE;
  const cellsHigh = height * CELLS_PER_TILE;
  const ground = new Float32Array(cellsWide * cellsHigh);
  for (let cy = 0; cy < cellsHigh; cy++)
    for (let cx = 0; cx < cellsWide; cx++) {
      const tile = (height - 1 - Math.floor(cy / CELLS_PER_TILE)) * width + Math.floor(cx / CELLS_PER_TILE);
      if (relief.levels[tile] < 0) continue;
      const x = ((cx % CELLS_PER_TILE) + 0.5) / CELLS_PER_TILE;
      const y = 1 - ((cy % CELLS_PER_TILE) + 0.5) / CELLS_PER_TILE;
      ground[cy * cellsWide + cx] = heightAt(relief.levels, relief.slopes, tile, x, y) * TEXELS_PER_TILE;
    }
  return ground;
}

/**
 * One step of the Mountain brush on exact (unrounded) rock heights round a point given in cells from the north-west.
 * `amount` texels are added at full reach (taken away when negative), fading to none at the radius; `hardness` (0 to
 * below 1) is the share of the radius at full reach. Raised rock starts from the ground's top; rock lowered to the
 * ground or below is gone.
 */
export function brushRockHeights(
  exact: Float32Array,
  ground: Float32Array,
  cellsWide: number,
  centre: { x: number; y: number },
  radius: number,
  hardness: number,
  amount: number,
) {
  const cellsHigh = exact.length / cellsWide;
  const inner = radius * hardness;
  for (let cy = Math.max(0, Math.floor(centre.y - radius)); cy <= Math.min(cellsHigh - 1, Math.ceil(centre.y + radius)); cy++)
    for (let cx = Math.max(0, Math.floor(centre.x - radius)); cx <= Math.min(cellsWide - 1, Math.ceil(centre.x + radius)); cx++) {
      const distance = Math.hypot(cx + 0.5 - centre.x, cy + 0.5 - centre.y);
      if (distance >= radius) continue;
      const t = distance <= inner ? 1 : (radius - distance) / (radius - inner);
      const reach = t * t * (3 - 2 * t);
      const index = cy * cellsWide + cx;
      if (amount > 0) exact[index] = Math.min(MAX_ROCK_HEIGHT, Math.max(exact[index], ground[index]) + amount * reach);
      else if (exact[index] > ground[index]) {
        const lowered = exact[index] + amount * reach;
        exact[index] = lowered > ground[index] ? lowered : 0;
      }
    }
}

/** Writes exact rock heights as whole texels, returning whether any stored height changed. */
export function storeRockHeights(exact: Float32Array, heights: number[]): boolean {
  let changed = false;
  for (let index = 0; index < exact.length; index++) {
    const value = Math.round(exact[index]);
    if (value === heights[index]) continue;
    heights[index] = value;
    changed = true;
  }
  return changed;
}
