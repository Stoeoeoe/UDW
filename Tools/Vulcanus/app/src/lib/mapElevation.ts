import type { Layer, MapCollision, MapRelief } from '../types/schema';
import { heightAt, isCliffEdge, isCliffShore, islandSlope } from './islandRelief';
import { bresenhamLine, circularBrush } from './algorithms';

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
    levels: Array(width * height).fill(0),
    slopes: Array(width * height).fill(0),
    ladders: [],
  };
}

/** Whether the tile is exposed rock. */
export function isRock(relief: MapRelief, cell: number) {
  return relief.rock?.[cell] === 1;
}

/** The tiles a ladder stands on: its foot and the tile it climbs onto. */
function ladderTiles(width: number, { x, y }: Cell) {
  return [y * width + x, (y + 1) * width + x];
}

export function validateMapRelief(relief: MapRelief, width: number, height: number, mapId: string) {
  const count = width * height;
  if (
    !Array.isArray(relief.levels) ||
    relief.levels.length !== count ||
    !Array.isArray(relief.slopes) ||
    relief.slopes.length !== count ||
    !Array.isArray(relief.ladders)
  ) {
    throw new Error(`Map '${mapId}' needs a level and slope for each tile and a ladder list.`);
  }
  if (relief.moisture !== undefined && (!Array.isArray(relief.moisture) || relief.moisture.length !== count
    || relief.moisture.some((value) => !(value >= 0 && value <= 1)))) {
    throw new Error(`Map '${mapId}' needs one moisture value from 0 to 1 per tile.`);
  }
  if (
    relief.levels.some((level) => !Number.isSafeInteger(level)) ||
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
  if (relief.rock !== undefined) {
    if (!Array.isArray(relief.rock) || relief.rock.length !== count || relief.rock.some((rock) => rock !== 0 && rock !== 1)) {
      throw new Error(`Map '${mapId}' needs a rock flag of 0 or 1 per tile.`);
    }
    const misplaced = relief.rock.findIndex(
      (rock, cell) => rock === 1 && (relief.levels[cell] < 0 || relief.slopes[cell] !== islandSlope.flat),
    );
    if (misplaced >= 0) {
      throw new Error(
        `Map '${mapId}' has rock on water or a ramp at tile ${misplaced % width},${Math.floor(misplaced / width)}.`,
      );
    }
    const ladder = relief.ladders.find((foot) => ladderTiles(width, foot).some((cell) => isRock(relief, cell)));
    if (ladder) throw new Error(`Map '${mapId}' has a ladder at ${ladder.x},${ladder.y} on rock.`);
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
  if (x <= 0 || x >= width - 1 || (y + 2) * width + x >= relief.levels.length) return false;
  const foot = y * width + x;
  const level = relief.levels[foot];
  const flatAt = (cell: number, at: number) =>
    relief.levels[cell] === at && relief.slopes[cell] === islandSlope.flat && !isRock(relief, cell);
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
  let changed = false;
  for (const point of bresenhamLine(from.x, from.y, to.x, to.y)) {
    for (const { x, y } of circularBrush(point.x, point.y, radius + 1)) {
      if (x < 0 || x >= width || y < 0 || y >= height) continue;
      const cell = y * width + x;
      if (relief.levels[cell] < 0 || relief.levels[cell] === level) continue;
      clearRamp(relief, width, cell);
      relief.levels[cell] = level;
      changed = true;
    }
  }
  if (changed) relief.ladders = relief.ladders.filter((foot) => ladderFits(relief, width, foot));
  return changed;
}

/**
 * Adds rock to, or with `rock` false removes it from, the tiles under a brush stroke. Water stays free of rock, and rock
 * clears the ramps and ladders it covers.
 */
export function paintRock(
  relief: MapRelief,
  width: number,
  height: number,
  from: Cell,
  to: Cell,
  radius: number,
  rock: boolean,
) {
  let changed = false;
  for (const point of bresenhamLine(from.x, from.y, to.x, to.y)) {
    for (const { x, y } of circularBrush(point.x, point.y, radius + 1)) {
      if (x < 0 || x >= width || y < 0 || y >= height) continue;
      const cell = y * width + x;
      if (relief.levels[cell] < 0 || isRock(relief, cell) === rock) continue;
      relief.rock ??= Array(width * height).fill(0);
      if (rock) clearRamp(relief, width, cell);
      relief.rock[cell] = rock ? 1 : 0;
      changed = true;
    }
  }
  if (changed) relief.ladders = relief.ladders.filter((foot) => ladderFits(relief, width, foot));
  return changed;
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
  const level = relief.levels[cell];
  const low = north ? cell - width : cell - dx;
  const high = north ? cell + 2 * width : cell + dx;
  const upper = cell + width;
  if (
    level < 0 ||
    [cell, low, high, ...(north ? [upper] : [])].some((tile) => isRock(relief, tile)) ||
    relief.slopes[cell] !== islandSlope.flat ||
    relief.levels[low] !== level ||
    relief.slopes[low] !== islandSlope.flat ||
    relief.levels[high] !== level + 1 ||
    relief.slopes[high] !== islandSlope.flat ||
    (north &&
      (relief.slopes[upper] !== islandSlope.flat ||
        ![level, level + 1].includes(relief.levels[upper])))
  )
    return false;
  if (north) {
    relief.slopes[cell] = islandSlope.risesNorthLower;
    relief.slopes[upper] = islandSlope.risesNorthUpper;
    relief.levels[upper] = level;
  } else {
    relief.slopes[cell] = direction === 'east' ? islandSlope.risesEast : islandSlope.risesWest;
  }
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
  const { levels, slopes, ladders } = relief;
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
