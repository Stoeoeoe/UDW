import type { MapRelief } from '../types/schema';
import { CELLS_PER_TILE } from './groundWeights';

/**
 * A relief's ground levels are stored on 4×4 cells per tile (`levelCells`), row-major from the north-west like the rock
 * heights. A levelCells array is never changed in place: replace it, as what is derived from it is kept by array.
 */

/** Stored form of a relief's level cells: [value, run, value, run, ...] runs. */
export interface WireLevelCells {
  cellsPerTile: typeof CELLS_PER_TILE;
  rle: number[];
}

export function encodeLevelCells(cells: readonly number[]): WireLevelCells {
  const rle: number[] = [];
  for (const level of cells) {
    if (rle.length > 0 && rle[rle.length - 2] === level) rle[rle.length - 1]++;
    else rle.push(level, 1);
  }
  return { cellsPerTile: CELLS_PER_TILE, rle };
}

export function decodeLevelCells(wire: WireLevelCells, width: number, height: number, mapId: string): number[] {
  if (wire?.cellsPerTile !== CELLS_PER_TILE)
    throw new Error(`Map '${mapId}' needs ground levels at ${CELLS_PER_TILE} cells per tile.`);
  const count = width * height * CELLS_PER_TILE ** 2;
  const cells: number[] = [];
  for (let i = 0; i < wire.rle.length; i += 2) for (let run = 0; run < wire.rle[i + 1]; run++) cells.push(wire.rle[i]);
  if (cells.length !== count) throw new Error(`Map '${mapId}' has ${cells.length} ground level cells, not ${count}.`);
  return cells;
}

/** The cells of tiles that each stand at one level, given per tile from the south-west. */
export function levelCellsOf(levels: readonly number[], width: number, height: number): number[] {
  const cellsWide = width * CELLS_PER_TILE;
  return Array.from({ length: cellsWide * height * CELLS_PER_TILE }, (_, cell) =>
    levels[(height - 1 - Math.floor(cell / cellsWide / CELLS_PER_TILE)) * width + Math.floor((cell % cellsWide) / CELLS_PER_TILE)]);
}

/** Where the cells of a tile (from the south-west) lie in `levelCells`. */
export function tileCells(width: number, height: number, tile: number): number[] {
  const column = (tile % width) * CELLS_PER_TILE;
  const row = (height - 1 - Math.floor(tile / width)) * CELLS_PER_TILE;
  return Array.from({ length: CELLS_PER_TILE ** 2 }, (_, at) =>
    (row + Math.floor(at / CELLS_PER_TILE)) * width * CELLS_PER_TILE + column + (at % CELLS_PER_TILE));
}

interface Tiles {
  width: number;
  levels: readonly number[];
  cut: Uint8Array;
}

const known = new WeakMap<readonly number[], Tiles>();

function tilesOf({ levelCells }: Pick<MapRelief, 'levelCells'>, width: number): Tiles {
  let tiles = known.get(levelCells);
  if (tiles?.width === width) return tiles;
  const height = levelCells.length / (width * CELLS_PER_TILE ** 2);
  const levels = new Array<number>(width * height);
  const cut = new Uint8Array(width * height);
  const values = new Array<number>(CELLS_PER_TILE ** 2);
  const cellsWide = width * CELLS_PER_TILE;
  for (let tile = 0; tile < levels.length; tile++) {
    const column = (tile % width) * CELLS_PER_TILE;
    const row = (height - 1 - Math.floor(tile / width)) * CELLS_PER_TILE;
    const first = levelCells[row * cellsWide + column];
    for (let at = 0; at < values.length; at++) {
      values[at] = levelCells[(row + Math.floor(at / CELLS_PER_TILE)) * cellsWide + column + (at % CELLS_PER_TILE)];
      if (values[at] !== first) cut[tile] = 1;
    }
    levels[tile] = cut[tile] ? mostFrequent(values) : first;
  }
  known.set(levelCells, (tiles = { width, levels, cut }));
  return tiles;
}

/** The value that occurs most often; of those that tie, the lowest. */
function mostFrequent(values: readonly number[]): number {
  let [best, times] = [values[0], 0];
  for (const value of values) {
    const count = values.filter((other) => other === value).length;
    if (count > times || (count === times && value < best)) [best, times] = [value, count];
  }
  return best;
}

/** The tiles, from the south-west, with a cell that differs between two level cell arrays of one map. */
export function changedTiles(before: readonly number[], after: readonly number[], width: number): number[] {
  const cellsWide = width * CELLS_PER_TILE;
  const height = after.length / (cellsWide * CELLS_PER_TILE);
  const found = new Set<number>();
  if (before !== after)
    for (let cell = 0; cell < after.length; cell++)
      if (before[cell] !== after[cell])
        found.add((height - 1 - Math.floor(cell / cellsWide / CELLS_PER_TILE)) * width + Math.floor((cell % cellsWide) / CELLS_PER_TILE));
  return [...found];
}

/** Each tile's level, from the south-west: the one most of its cells have. */
export const tileLevels = (relief: Pick<MapRelief, 'levelCells'>, width: number): readonly number[] =>
  tilesOf(relief, width).levels;

/** 1 for each tile, from the south-west, that a cliff runs through: its cells are not all of one level. */
export const cutTiles = (relief: Pick<MapRelief, 'levelCells'>, width: number): Readonly<Uint8Array> =>
  tilesOf(relief, width).cut;
