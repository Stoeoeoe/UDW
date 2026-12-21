import { CELLS_PER_TILE } from './groundWeights';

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
