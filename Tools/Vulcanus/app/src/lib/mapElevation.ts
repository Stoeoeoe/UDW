import type { Layer, MapCollision, MapRelief } from '../types/schema';
import { heightAt, isCliffEdge, isCliffShore, islandSlope } from './islandRelief';
import { bresenhamLine, circularBrush } from './algorithms';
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

export function paintElevation(
  relief: MapRelief,
  width: number,
  height: number,
  from: Cell,
  to: Cell,
  radius: number,
  level: number,
) {
  const levels = tileLevels(relief, width);
  const cells = relief.levelCells.slice();
  let changed = false;
  for (const point of bresenhamLine(from.x, from.y, to.x, to.y)) {
    for (const { x, y } of circularBrush(point.x, point.y, radius + 1)) {
      if (x < 0 || x >= width || y < 0 || y >= height) continue;
      const cell = y * width + x;
      const own = tileCells(width, height, cell);
      if (levels[cell] < 0 || own.every((at) => cells[at] === level)) continue;
      clearRamp(relief, width, cell);
      for (const at of own) cells[at] = level;
      changed = true;
    }
  }
  if (changed) relief.levelCells = cells;
  if (changed) relief.ladders = relief.ladders.filter((foot) => ladderFits(relief, width, foot));
  return changed;
}

/** Gives all of each tile's cells one level: a ramp or a ladder stands on whole tiles. */
function evenTiles(relief: MapRelief, width: number, tiles: readonly (readonly [tile: number, level: number])[]) {
  const height = relief.levelCells.length / (width * CELLS_PER_TILE ** 2);
  const cells = relief.levelCells.slice();
  for (const [tile, level] of tiles) for (const at of tileCells(width, height, tile)) cells[at] = level;
  relief.levelCells = cells;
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
