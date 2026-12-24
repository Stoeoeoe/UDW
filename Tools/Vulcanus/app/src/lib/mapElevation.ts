import type { Layer, MapCollision, MapRelief } from '../types/schema';
import { heightAt, isCliffEdge, isCliffShore, islandSlope } from './islandRelief';
import { CELLS_PER_TILE } from './groundWeights';
import { tileCells, tileLevels } from './reliefCells';

type Cell = { x: number; y: number };
export type RampDirection = 'north' | 'east' | 'west';
export const MAX_ELEVATION_LEVEL = 16; // Same range as the island planner's Geography settings.

export function createElevationLayer(layers: readonly Layer[]): Layer {
  let id = 'elevation';
  for (let suffix = 2; layers.some((layer) => layer.id === id); suffix++) {
    id = `elevation-${suffix}`;
  }
  return {
    id,
    name: 'Elevation',
    kind: 'elevation',
    visible: true,
    locked: false,
    opacity: 1,
    zOrder: 0,
  };
}

export function createFlatRelief(width: number, height: number): MapRelief {
  return {
    levelCells: Array(width * height * CELLS_PER_TILE ** 2).fill(0),
    slopes: Array(width * height).fill(0),
    ladders: [],
  };
}

export function validateMapRelief(relief: MapRelief, width: number, height: number, mapId: string) {
  const count = width * height;
  if (
    !Array.isArray(relief.levelCells) ||
    relief.levelCells.length !== count * CELLS_PER_TILE ** 2 ||
    (relief.cliffTypes && relief.cliffTypes.length !== relief.levelCells.length) ||
    (relief.cliffLedges && relief.cliffLedges.length !== relief.levelCells.length) ||
    !Array.isArray(relief.slopes) ||
    relief.slopes.length !== count ||
    !Array.isArray(relief.ladders)
  ) {
    throw new Error(`Map '${mapId}' needs ground levels on every cell, a slope for each tile and a ladder list.`);
  }
  if (relief.moisture !== undefined && (!Array.isArray(relief.moisture) || relief.moisture.length !== count
    || relief.moisture.some((value) => !(value >= 0 && value <= 1)))) {
    throw new Error(`Map '${mapId}' needs one moisture value from 0 to 1 per tile.`);
  }
  if (
    relief.levelCells.some((level) => !Number.isSafeInteger(level)) ||
    relief.slopes.some(
      (slope) => !Number.isInteger(slope) || slope < 0 || slope > islandSlope.risesWest,
    ) ||
    relief.ladders.some(
      (foot) =>
        !foot ||
        !Number.isInteger(foot.x) ||
        !Number.isInteger(foot.y) ||
        foot.x < 0 ||
        foot.x >= width ||
        foot.y < 0 ||
        foot.y >= height - 1,
    )
  ) {
    throw new Error(`Map '${mapId}' has an invalid relief level, slope or ladder position.`);
  }
}

function clearRamp(relief: MapRelief, width: number, cell: number) {
  const slope = relief.slopes[cell];
  if (
    slope === islandSlope.risesNorthLower &&
    relief.slopes[cell + width] === islandSlope.risesNorthUpper
  ) {
    relief.slopes[cell + width] = islandSlope.flat;
  }
  if (
    slope === islandSlope.risesNorthUpper &&
    relief.slopes[cell - width] === islandSlope.risesNorthLower
  ) {
    relief.slopes[cell - width] = islandSlope.flat;
  }
  relief.slopes[cell] = islandSlope.flat;
}

export function ladderFits(relief: MapRelief, width: number, { x, y }: Cell) {
  const levels = tileLevels(relief, width);
  if (x <= 0 || x >= width - 1 || (y + 2) * width + x >= levels.length) return false;
  const foot = y * width + x;
  const level = levels[foot];
  const flatAt = (cell: number, at: number) => levels[cell] === at && relief.slopes[cell] === islandSlope.flat;
  return (
    level >= 0 &&
    [foot - 1, foot, foot + 1].every((cell) => flatAt(cell, level)) &&
    [foot + width - 1, foot + width, foot + width + 1, foot + 2 * width].every((cell) =>
      flatAt(cell, level + 1),
    )
  );
}

/** A point on the map, in tiles from its south-west corner. */
export interface BrushPoint {
  x: number;
  north: number;
}

/** The tiles the ramps and ladders stand on and need as they are. */
export function accessTiles(relief: Pick<MapRelief, 'slopes' | 'ladders'>, width: number): Set<number> {
  const tiles = new Set(relief.ladders.flatMap((foot) => ladderTiles(width, foot)));
  relief.slopes.forEach((slope, tile) => {
    if (slope === islandSlope.risesNorthLower || slope === islandSlope.risesNorthUpper) {
      const lower = slope === islandSlope.risesNorthLower ? tile : tile - width;
      for (const step of [-1, 0, 1, 2]) tiles.add(lower + step * width);
    } else if (slope !== islandSlope.flat) for (const step of [-1, 0, 1]) tiles.add(tile + step);
  });
  return tiles;
}

function forEachBrushCell(
  relief: MapRelief,
  width: number,
  height: number,
  from: BrushPoint,
  to: BrushPoint,
  radius: number,
  water: Uint8Array | undefined,
  visit: (cell: number) => void,
) {
  const [cellsWide, cellsHigh] = [width * CELLS_PER_TILE, height * CELLS_PER_TILE];
  const reach = (radius + 0.5) * CELLS_PER_TILE;
  // In cells from the north-west, as they are stored.
  const inCells = ({ x, north }: BrushPoint) => [x * CELLS_PER_TILE, (height - north) * CELLS_PER_TILE];
  const [[ax, ay], [bx, by]] = [inCells(from), inCells(to)];
  const [dx, dy] = [bx - ax, by - ay];
  const squared = dx * dx + dy * dy;
  const kept = accessTiles(relief, width);
  for (let row = Math.max(Math.floor(Math.min(ay, by) - reach), 0); row <= Math.min(Math.max(ay, by) + reach, cellsHigh - 1); row++) {
    const north = height - 1 - Math.floor(row / CELLS_PER_TILE);
    for (let column = Math.max(Math.floor(Math.min(ax, bx) - reach), 0); column <= Math.min(Math.max(ax, bx) + reach, cellsWide - 1); column++) {
      const cell = row * cellsWide + column;
      if (relief.levelCells[cell] < 0 || water?.[(cellsHigh - 1 - row) * cellsWide + column]) continue;
      const along = squared ? Math.min(Math.max(((column + 0.5 - ax) * dx + (row + 0.5 - ay) * dy) / squared, 0), 1) : 0;
      if (Math.hypot(column + 0.5 - ax - along * dx, row + 0.5 - ay - along * dy) > reach) continue;
      if (kept.has(north * width + Math.floor(column / CELLS_PER_TILE))) continue;
      visit(cell);
    }
  }
}

/**
 * Sets the level of every ground cell within the round brush's reach of the way from `from` to `to`, `radius` tiles
 * round the tile it stands on, so at least one tile wide. It leaves the sea, the tiles of ramps and ladders, and the
 * cells `water` marks as under painted water (`waterCells`, row-major from the south-west). Ground it covers above level
 * 0 gets `cliffType`, the rock of its cliffs ('' for the default), also where it already stood at that level.
 */
export function paintElevation(
  relief: MapRelief,
  width: number,
  height: number,
  from: BrushPoint,
  to: BrushPoint,
  radius: number,
  level: number,
  water?: Uint8Array,
  cliffType = '',
) {
  const cellCount = width * height * CELLS_PER_TILE ** 2;
  const type = level > 0 ? cliffType : '';
  let cells: number[] | undefined;
  let types: string[] | undefined;
  let ledges: boolean[] | undefined;
  forEachBrushCell(relief, width, height, from, to, radius, water, (cell) => {
    const own = relief.levelCells[cell];
    const retype = (relief.cliffTypes?.[cell] ?? '') !== type;
    const clearLedge = level <= 0 && !!(relief.cliffLedges?.[cell]);
    if (own === level && !retype && !clearLedge) return;
    if (own !== level) {
      cells ??= relief.levelCells.slice();
      cells[cell] = level;
    }
    if (retype) {
      types ??= relief.cliffTypes?.slice() ?? new Array<string>(cellCount).fill('');
      types[cell] = type;
    }
    if (clearLedge) {
      ledges ??= relief.cliffLedges!.slice();
      ledges[cell] = false;
    }
  });
  if (cells) relief.levelCells = cells;
  if (types) relief.cliffTypes = types;
  if (ledges) relief.cliffLedges = ledges;
  return !!cells || !!types || !!ledges;
}

/** Marks or erases pull-up ledges on raised ground cells (`level > 0`) within the round brush's reach. */
export function paintCliffLedges(
  relief: MapRelief,
  width: number,
  height: number,
  from: BrushPoint,
  to: BrushPoint,
  radius: number,
  enabled: boolean,
  water?: Uint8Array,
) {
  const cellCount = width * height * CELLS_PER_TILE ** 2;
  let ledges: boolean[] | undefined;
  forEachBrushCell(relief, width, height, from, to, radius, water, (cell) => {
    const mark = enabled && relief.levelCells[cell] > 0;
    if (!!(relief.cliffLedges?.[cell]) === mark) return;
    ledges ??= relief.cliffLedges?.slice() ?? new Array<boolean>(cellCount).fill(false);
    ledges[cell] = mark;
  });
  if (ledges) relief.cliffLedges = ledges;
  return !!ledges;
}

/** Gives all of each tile's cells one level: a ramp or a ladder stands on whole tiles. */
function evenTiles(relief: MapRelief, width: number, tiles: readonly (readonly [tile: number, level: number])[]) {
  const height = relief.levelCells.length / (width * CELLS_PER_TILE ** 2);
  const cells = relief.levelCells.slice();
  for (const [tile, level] of tiles) for (const at of tileCells(width, height, tile)) cells[at] = level;
  relief.levelCells = cells;
  // Ground brought down to 0 has no cliffs, so no type or ledge.
  if (relief.cliffTypes?.some((type, at) => type && cells[at] <= 0))
    relief.cliffTypes = relief.cliffTypes.map((type, at) => (cells[at] > 0 ? type : ''));
  if (relief.cliffLedges?.some((ledge, at) => ledge && cells[at] <= 0))
    relief.cliffLedges = relief.cliffLedges.map((ledge, at) => (cells[at] > 0 && ledge));
}

/** Adds a ladder where it fits. */
export function placeElevationLadder(relief: MapRelief, width: number, foot: Cell) {
  if (!ladderFits(relief, width, foot)) return false;
  relief.ladders = [...relief.ladders, foot];
  const levels = tileLevels(relief, width);
  evenTiles(relief, width, ladderTiles(width, foot).map((tile) => [tile, levels[tile]]));
  return true;
}

/** The tiles a ladder needs as they are: its foot's row, the row above and the tile behind the ladder's top. */
function ladderTiles(width: number, { x, y }: Cell) {
  const foot = y * width + x;
  return [foot - 1, foot, foot + 1, foot + width - 1, foot + width, foot + width + 1, foot + 2 * width];
}

export function placeElevationRamp(
  relief: MapRelief,
  width: number,
  foot: Cell,
  direction: RampDirection,
) {
  const { x, y } = foot;
  const dx = direction === 'east' ? 1 : direction === 'west' ? -1 : 0;
  if (dx && (x - dx < 0 || x - dx >= width || x + dx < 0 || x + dx >= width)) return false;
  const cell = y * width + x;
  const north = direction === 'north';
  const levels = tileLevels(relief, width);
  const level = levels[cell];
  const low = north ? cell - width : cell - dx;
  const high = north ? cell + 2 * width : cell + dx;
  const upper = cell + width;
  if (
    level < 0 ||
    relief.slopes[cell] !== islandSlope.flat ||
    levels[low] !== level ||
    relief.slopes[low] !== islandSlope.flat ||
    levels[high] !== level + 1 ||
    relief.slopes[high] !== islandSlope.flat ||
    (north &&
      (relief.slopes[upper] !== islandSlope.flat ||
        ![level, level + 1].includes(levels[upper])))
  )
    return false;
  if (north) {
    relief.slopes[cell] = islandSlope.risesNorthLower;
    relief.slopes[upper] = islandSlope.risesNorthUpper;
  } else {
    relief.slopes[cell] = direction === 'east' ? islandSlope.risesEast : islandSlope.risesWest;
  }
  evenTiles(relief, width, north ? [[low, level], [cell, level], [upper, level], [high, level + 1]]
    : [[low, level], [cell, level], [high, level + 1]]);
  relief.ladders = relief.ladders.filter((ladder) => ladderFits(relief, width, ladder));
  return true;
}

export function eraseElevationAccess(relief: MapRelief, width: number, { x, y }: Cell) {
  const cell = y * width + x;
  const hasRamp = relief.slopes[cell] !== islandSlope.flat;
  const ladders = relief.ladders.filter((foot) => foot.x !== x || foot.y !== y);
  if (!hasRamp && ladders.length === relief.ladders.length) return false;
  clearRamp(relief, width, cell);
  relief.ladders = ladders;
  return true;
}

export function mapCliffEdges(
  relief: MapRelief,
  width: number,
  height: number,
  showLadderCliffs = false,
) {
  const { slopes, ladders } = relief;
  const levels = tileLevels(relief, width);
  const surface = {
    width,
    elevation: levels,
    slopes,
    ladders: showLadderCliffs ? undefined : ladders,
  };
  const cliff = (a: number, b: number) =>
    levels[a] < 0 || levels[b] < 0
      ? isCliffShore(Math.max(levels[a], levels[b]))
      : isCliffEdge(surface, a, b);
  const edges: { id: string; x: number; y: number; east: boolean; rise: number }[] = [];
  // Positive rise puts the low side west or south. Shore faces stop at the water surface.
  const riseAcross = (a: number, b: number, east: boolean) => {
    const point = (along: number) =>
      Math.max(0, heightAt(levels, slopes, b, east ? 0 : along, east ? along : 0)) -
      Math.max(0, heightAt(levels, slopes, a, east ? 1 : along, east ? along : 1));
    return point(0.5) || point(0);
  };
  levels.forEach((_, cell) => {
    const x = cell % width;
    const y = height - 1 - Math.floor(cell / width);
    if (x < width - 1 && cliff(cell, cell + 1))
      edges.push({
        id: `cliff-e-${cell}`,
        x: x + 1,
        y,
        east: true,
        rise: riseAcross(cell, cell + 1, true),
      });
    if (y > 0 && cliff(cell, cell + width))
      edges.push({
        id: `cliff-n-${cell}`,
        x,
        y,
        east: false,
        rise: riseAcross(cell, cell + width, false),
      });
  });
  return edges;
}

export function mapCliffCollisions(
  relief: MapRelief,
  width: number,
  height: number,
  tileSize: number,
): MapCollision[] {
  return mapCliffEdges(relief, width, height).map(({ id, x, y, east }) => ({
    id,
    label: 'Cliff edge',
    shape: 'rectangle',
    position: [x * tileSize, y * tileSize],
    size: east ? [1, tileSize] : [tileSize, 1],
    tags: ['cliff'],
  }));
}

export function isBakedCliffCollision(collision: MapCollision) {
  return /^cliff-[en]-\d+$/.test(collision.id) && collision.tags?.includes('cliff');
}
