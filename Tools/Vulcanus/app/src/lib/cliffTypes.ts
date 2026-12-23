import type { MapRelief } from '../types/schema';
import { CELLS_PER_TILE } from './groundWeights';
import { changedTiles } from './reliefCells';

/**
 * The rock type of each cliff: that of the higher ground it stands round, kept per cell beside the levels
 * (`MapRelief.cliffTypes`). '' is the default.
 */

/** The rock type of the cliffs that have none of their own: the map's, else the palette's. The one place that decides it. */
export const defaultCliffType = (relief: Pick<MapRelief, 'cliffRockType'> | null | undefined,
  palette: { cliffRockType?: string } | null | undefined) => relief?.cliffRockType ?? palette?.cliffRockType;

/** How far round a point of a cliff its higher ground is looked for, in cells. */
const REACH = 2;

/**
 * The stored type of the higher ground behind a point of a cliff: of the nearest cell there standing at the cliff's
 * top, or the highest near it. `x, north` in tiles, `nx, ny` the way the cliff faces, `top` in levels.
 */
export function cliffTypeAt(
  width: number,
  height: number,
  { levelCells, cliffTypes }: MapRelief,
  x: number,
  north: number,
  nx: number,
  ny: number,
  top: number,
): string {
  if (!cliffTypes) return '';
  const [wide, high] = [width * CELLS_PER_TILE, height * CELLS_PER_TILE];
  // A cell back from the line, on the higher side.
  const [cx, cy] = [x * CELLS_PER_TILE - nx, north * CELLS_PER_TILE - ny];
  const wanted = Math.ceil(top - 1e-6);
  let [best, found] = [Infinity, ''];
  for (let j = Math.max(Math.floor(cy) - REACH, 0); j <= Math.min(Math.floor(cy) + REACH, high - 1); j++)
    for (let i = Math.max(Math.floor(cx) - REACH, 0); i <= Math.min(Math.floor(cx) + REACH, wide - 1); i++) {
      const cell = (high - 1 - j) * wide + i;
      const level = levelCells[cell];
      if (level <= 0) continue;
      const score = (wanted - Math.min(level, wanted)) * 1000 + (i + 0.5 - cx) ** 2 + (j + 0.5 - cy) ** 2;
      if (score < best) [best, found] = [score, cliffTypes[cell]];
    }
  return found;
}

/** The tiles, from the south-west, with a cell whose level or cliff type differs. */
export function changedCliffTiles(before: MapRelief, after: MapRelief, width: number): number[] {
  const levels = changedTiles(before.levelCells, after.levelCells, width);
  if (before.cliffTypes === after.cliffTypes) return levels;
  const none = () => new Array<string>(after.levelCells.length).fill('');
  return [...new Set([...levels, ...changedTiles(before.cliffTypes ?? none(), after.cliffTypes ?? none(), width)])];
}
