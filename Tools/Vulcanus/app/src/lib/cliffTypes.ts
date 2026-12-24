import type { MapRelief } from '../types/schema';
import { CELLS_PER_TILE } from './groundWeights';
import { changedTiles } from './reliefCells';
import type { WireRockVegetation } from './rockHeights';

/**
 * The rock type and pull-up ledge state of each cliff: that of the higher ground it stands round, kept per cell
 * beside the levels (`MapRelief.cliffTypes`, `MapRelief.cliffLedges`). '' is the default rock type.
 */

/** The rock type of the cliffs that have none of their own: the map's, else the palette's. The one place that decides it. */
export const defaultCliffType = (relief: Pick<MapRelief, 'cliffRockType'> | null | undefined,
  palette: { cliffRockType?: string } | null | undefined) => relief?.cliffRockType ?? palette?.cliffRockType;

/** How far round a point of a cliff its higher ground is looked for, in cells. */
const REACH = 2;

/**
 * Index of the cell behind a point of a cliff (`x, north` in tiles, `nx, ny` outward facing, `top` in levels),
 * preferring cells standing at `top`; -1 if none.
 */
function cliffCellAt(
  width: number,
  height: number,
  levelCells: readonly number[],
  x: number,
  north: number,
  nx: number,
  ny: number,
  top: number,
): number {
  const [wide, high] = [width * CELLS_PER_TILE, height * CELLS_PER_TILE];
  // A cell back from the line, on the higher side.
  const [cx, cy] = [x * CELLS_PER_TILE - nx, north * CELLS_PER_TILE - ny];
  const wanted = Math.ceil(top - 1e-6);
  let [best, found] = [Infinity, -1];
  for (let j = Math.max(Math.floor(cy) - REACH, 0); j <= Math.min(Math.floor(cy) + REACH, high - 1); j++)
    for (let i = Math.max(Math.floor(cx) - REACH, 0); i <= Math.min(Math.floor(cx) + REACH, wide - 1); i++) {
      const cell = (high - 1 - j) * wide + i;
      const level = levelCells[cell];
      if (level <= 0) continue;
      const score = (wanted - Math.min(level, wanted)) * 1000 + (i + 0.5 - cx) ** 2 + (j + 0.5 - cy) ** 2;
      if (score < best) [best, found] = [score, cell];
    }
  return found;
}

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
  const cell = cliffCellAt(width, height, levelCells, x, north, nx, ny, top);
  return cell >= 0 ? cliffTypes[cell] : '';
}

/** Whether the higher ground behind a cliff point is marked as a pull-up ledge. */
export function cliffLedgeAt(
  width: number,
  height: number,
  { levelCells, cliffLedges }: Pick<MapRelief, 'levelCells' | 'cliffLedges'>,
  x: number,
  north: number,
  nx: number,
  ny: number,
  top: number,
): boolean {
  if (!cliffLedges) return false;
  const cell = cliffCellAt(width, height, levelCells, x, north, nx, ny, top);
  return cell >= 0 && !!cliffLedges[cell];
}

export function encodeCliffLedges(ledges: readonly boolean[]): WireRockVegetation {
  const rle: number[] = [];
  for (const ledge of ledges) {
    const value = ledge ? 1 : 0;
    if (rle.length > 0 && rle[rle.length - 2] === value) rle[rle.length - 1]++;
    else rle.push(value, 1);
  }
  return { cellsPerTile: CELLS_PER_TILE, rle };
}

export function decodeCliffLedges(wire: WireRockVegetation, width: number, height: number, mapId: string): boolean[] {
  if (wire.cellsPerTile !== CELLS_PER_TILE)
    throw new Error(`Map '${mapId}' has cliff ledges at ${wire.cellsPerTile} cells per tile, not ${CELLS_PER_TILE}.`);
  const ledges: boolean[] = [];
  for (let i = 0; i < wire.rle.length; i += 2) {
    const value = wire.rle[i];
    if (value !== 0 && value !== 1)
      throw new Error(`Map '${mapId}' has invalid cliff ledge value ${value}; expected 0 or 1.`);
    for (let run = 0; run < wire.rle[i + 1]; run++) ledges.push(value === 1);
  }
  const cellCount = width * height * CELLS_PER_TILE ** 2;
  if (ledges.length !== cellCount)
    throw new Error(`Map '${mapId}' has ${ledges.length} cliff ledge cells, not ${cellCount}.`);
  return ledges;
}

/** The tiles, from the south-west, with a cell whose level, cliff type, or ledge mark differs. */
export function changedCliffTiles(before: MapRelief, after: MapRelief, width: number): number[] {
  let changed = changedTiles(before.levelCells, after.levelCells, width);
  if (before.cliffTypes !== after.cliffTypes) {
    const none = () => new Array<string>(after.levelCells.length).fill('');
    changed = [...changed, ...changedTiles(before.cliffTypes ?? none(), after.cliffTypes ?? none(), width)];
  }
  if (before.cliffLedges !== after.cliffLedges) {
    const none = () => new Array<boolean>(after.levelCells.length).fill(false);
    changed = [...changed, ...changedTiles(before.cliffLedges ?? none(), after.cliffLedges ?? none(), width)];
  }
  return [...new Set(changed)];
}
