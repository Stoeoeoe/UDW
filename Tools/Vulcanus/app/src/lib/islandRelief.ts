import {
  noiseField,
  randomStream,
  tileIndex,
  type GeographyRoute,
  type TerrainCell,
} from './islandGeography';
import type { IslandIntent, IslandLandform, IslandRidgeLandform, Tile } from './islandPlanningModel';

type Settings = NonNullable<IslandIntent['geography']>;

/**
 * The shape of a tile's top, rising from its level (its height on the low side), with the same values as Unity's
 * `TileSlope`. One level is one tile of cliff. A ramp rising east or west climbs one level in one tile; a ramp rising
 * north climbs one level over two tiles, a lower and an upper half, which both store the lower level. Ramps never rise
 * south, since they would face away from the camera.
 */
export const islandSlope = {
  flat: 0,
  risesNorthLower: 1,
  risesNorthUpper: 2,
  risesEast: 3,
  risesWest: 4,
} as const;

/**
 * The heights of a planned island: levels below 0 are water depths, slopes are given per tile, and each ladder by the
 * tile at its foot, south of a straight cliff one level high, as in Unity's `WorldMaps.Ladders`.
 */
export interface IslandRelief {
  width: number;
  elevation?: readonly number[];
  slopes?: readonly number[];
  ladders?: readonly Tile[];
}

/** Land one level or more above the water ends in a cliff at the shore. */
export function isCliffShore(landLevel: number) {
  return landLevel > 0;
}

// Height of a tile's top at a point inside it, given in tiles from its south-west corner (0 to 1).
export function heightAt(
  elevation: readonly number[],
  slopes: readonly number[],
  cell: number,
  x: number,
  y: number,
) {
  const level = elevation[cell];
  switch (slopes[cell]) {
    case islandSlope.flat:
      return level;
    case islandSlope.risesNorthLower:
      return level + y * 0.5;
    case islandSlope.risesNorthUpper:
      return level + 0.5 + y * 0.5;
    case islandSlope.risesEast:
      return level + x;
    case islandSlope.risesWest:
      return level + 1 - x;
    default:
      throw new Error(`Unknown tile slope ${slopes[cell]}.`);
  }
}

/**
 * Whether walking between two side-by-side land tiles crosses a cliff, by Unity's step rule (`WorldMaps.CanStep`): a
 * step is open straight up or down a ladder, and otherwise only where both tops meet at the same height at both ends of
 * their shared edge, so the level changes only along ramps and ladders. Without elevation every step is open; without
 * ladders, as for drawing cliffs, a ladder's cliff counts as one.
 */
export function isCliffEdge({ width, elevation, slopes, ladders }: IslandRelief, a: number, b: number) {
  if (!elevation) return false;
  if (!slopes) throw new Error('Island elevation needs its tile slopes.');
  const dx = (b % width) - (a % width);
  const dy = Math.floor(b / width) - Math.floor(a / width);
  const foot = dy > 0 ? a : b;
  if (dx === 0 && ladders?.some(({ x, y }) => y * width + x === foot)) return false;
  // The ends of the shared edge in a's local coordinates; in b's they lie one step back.
  const x = dx > 0 ? 1 : 0;
  const y = dy > 0 ? 1 : 0;
  const ends = dx !== 0 ? [[x, 0], [x, 1]] : [[0, y], [1, y]];
  return ends.some(
    ([ex, ey]) =>
      heightAt(elevation, slopes, a, ex, ey) !== heightAt(elevation, slopes, b, ex - dx, ey - dy),
  );
}

export function adjacentIslandCells(cell: number, width: number, height: number) {
  const x = cell % width;
  const cells: number[] = [];
  if (x > 0) cells.push(cell - 1);
  if (x < width - 1) cells.push(cell + 1);
  if (cell >= width) cells.push(cell - width);
  if (cell + width < width * height) cells.push(cell + width);
  return cells;
}

const ridgeCenters = {
  north: [0.5, 0.72],
  south: [0.5, 0.28],
  east: [0.72, 0.5],
  west: [0.28, 0.5],
  center: [0.5, 0.5],
};

export function islandRidgeProfile(
  ridge: Pick<IslandRidgeLandform, 'id' | 'area' | 'length' | 'steepness'>,
  width: number,
  height: number,
  seed: number,
) {
  const random = randomStream(seed, `ridge/${ridge.id}`);
  const [x, y] = ridgeCenters[ridge.area].map((coordinate) => coordinate + (random() - 0.5) * 0.12);
  const span = (ridge.length.min + random() * (ridge.length.max - ridge.length.min)) / 100;
  const vertical = ridge.area === 'east' || ridge.area === 'west';
  const tilt = (random() - 0.5) * 0.35;
  return (cell: number) => {
    const dx = ((cell % width) + 0.5) / width - x;
    const dy = (Math.floor(cell / width) + 0.5) / height - y;
    const along = vertical ? dy : dx;
    const across = (vertical ? dx : dy) - along * tilt;
    const distance = Math.hypot(along / (span * 0.5), across / (span * 0.24));
    const flank = Math.max(0, Math.min(1, (1 - distance) / 0.8));
    return flank ** ridge.steepness;
  };
}

export function buildIslandElevation({
  width,
  height,
  terrain,
  settings,
  landing,
  levelled,
  routes,
  random,
  seed,
  landforms,
}: {
  width: number;
  height: number;
  terrain: TerrainCell[];
  settings: Settings;
  landing: Tile[];
  /** Areas levelled to one height, such as ponds and their margins. */
  levelled: readonly Tile[][];
  routes: readonly GeographyRoute[];
  random: () => number;
  seed: number;
  landforms: readonly IslandLandform[];
}) {
  const neighbors = (cell: number) => adjacentIslandCells(cell, width, height);
  const coast = terrain.map(() => 0);
  const coastQueue: number[] = [];
  // Distance from the shoreline on either side of the already planned land/water boundary.
  terrain.forEach((surface, cell) => {
    if (neighbors(cell).some((next) => (terrain[next] === 0) !== (surface === 0))) {
      coast[cell] = 1;
      coastQueue.push(cell);
    }
  });
  for (const cell of coastQueue) {
    for (const next of neighbors(cell)) {
      if (coast[next] !== 0) continue;
      coast[next] = coast[cell] + 1;
      coastQueue.push(next);
    }
  }
  const broad = noiseField(width, height, 12, random);
  const detail = noiseField(width, height, 4, random);
  const elevation = terrain.map((surface, cell) => {
    if (surface === 0) return -Math.min(16, Math.max(1, coast[cell]));
    const point = { x: cell % width, y: Math.floor(cell / width) };
    const ridge = broad(point) * 0.75 + detail(point) * 0.25;
    const inland = 1 - Math.exp((-coast[cell] * settings.shoreRise) / 5);
    // Each level takes an equal share of the rise, so the land nearest the water stays at sea level as a beach.
    const rise = (settings.relief + 1) * inland * (0.3 + 0.7 * ridge);
    return Math.min(settings.relief, Math.floor(rise));
  });

  const landingCells = landing.map((point) => tileIndex(point, width));
  const reserved = new Set([
    ...landingCells,
    ...routes.flatMap(({ corridor }) => corridor.map((point) => tileIndex(point, width))),
  ]);
  for (const ridge of landforms) {
    if (!ridge.enabled || ridge.kind !== 'ridge') continue;
    const profile = islandRidgeProfile(ridge, width, height, seed);
    elevation.forEach((level, cell) => {
      if (level < 0 || level >= ridge.height || reserved.has(cell)) return;
      elevation[cell] = Math.round(level + (ridge.height - level) * profile(cell));
    });
  }
  formTerraces(elevation, width, height, settings.minimumPlateau);
  const settled = new Set<number>();
  for (const cell of landingCells)
    if (terrain[cell] !== 0) {
      elevation[cell] = 0;
      settled.add(cell);
    }
  // Ease steep shores around the landing into a small natural beach cove (only lowering level-1 tiles
  // so we never create a 2-level cliff jump or cut through a levelled area).
  const levelledCells = new Set(levelled.flatMap((area) => area.map((point) => tileIndex(point, width))));
  const landPoints = landing.filter((point) => terrain[tileIndex(point, width)] !== 0);
  if (landPoints.length) {
    const cx = landPoints.reduce((sum, p) => sum + p.x, 0) / landPoints.length;
    const cy = landPoints.reduce((sum, p) => sum + p.y, 0) / landPoints.length;
    const maxReach = 5;
    for (let y = Math.max(0, Math.floor(cy - maxReach)); y <= Math.min(height - 1, Math.ceil(cy + maxReach)); y++) {
      for (let x = Math.max(0, Math.floor(cx - maxReach)); x <= Math.min(width - 1, Math.ceil(cx + maxReach)); x++) {
        const cell = tileIndex({ x, y }, width);
        if (terrain[cell] === 0 || elevation[cell] !== 1 || levelledCells.has(cell) || reserved.has(cell)) continue;
        // Keep level-1 tiles that directly border level-2+ ground so we never turn a 1-level step into a cliff wall.
        if (neighbors(cell).some((next) => elevation[next] > 1)) continue;
        const dist = Math.hypot(x - cx, y - cy);
        const wobble = 0.8 + 0.42 * detail({ x, y });
        if (dist <= 3.9 * wobble) elevation[cell] = 0;
      }
    }
  }
  // Each levelled area takes the height most of its land already has, so it sits into the land around it.
  for (const area of levelled) {
    const cells = area.map((point) => tileIndex(point, width)).filter((cell) => terrain[cell] !== 0);
    const counts = new Map<number, number>();
    for (const cell of cells) counts.set(Math.max(0, elevation[cell]), (counts.get(Math.max(0, elevation[cell])) ?? 0) + 1);
    const [level] = [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best), [0, -1]);
    for (const cell of cells) {
      elevation[cell] = level;
      settled.add(cell);
    }
  }
  const slopes: number[] = elevation.map(() => islandSlope.flat);
  const ladders: Tile[] = [];
  // Lay the routes outwards from settled ground, starting at the landing, so each route meets the ground before it
  // where it begins. A route that only ends at settled ground is laid from that end.
  const touches = (point: Tile | undefined) => {
    if (!point) return false;
    const cell = tileIndex(point, width);
    return settled.has(cell) || neighbors(cell).some((next) => settled.has(next));
  };
  const pending = [...routes];
  while (pending.length) {
    const fromStart = pending.findIndex(({ centerline }) => touches(centerline[0]));
    const fromEnd = pending.findIndex(({ centerline }) => touches(centerline.at(-1)));
    const reversed = fromStart < 0 && fromEnd >= 0;
    const [route] = pending.splice(reversed ? fromEnd : Math.max(fromStart, 0), 1);
    layRoute(
      reversed ? { ...route, centerline: [...route.centerline].reverse() } : route,
      { width, elevation, slopes, ladders },
      terrain,
      settled,
    );
  }
  return { elevation, slopes, ladders };
}

/**
 * Makes a walking route walkable by Unity's step rule. Along its centerline the route keeps its level; where the land
 * ahead lies higher or lower, it climbs or descends one level by a ramp if a ramp can face that way (rising north over
 * two tiles, or east or west over one). Where a ramp rising north has no room, it takes a ladder if the cliff fits one
 * as in Unity's `AddLadders`: the foot and the tiles beside it share a level, and the three tiles above and the one
 * above the top stand one level higher, all flat. Otherwise it is cut level through the slope. The corridor tiles beside the
 * centerline take the shape of the tile they lie across from, so a wide route gets a wide ramp, and the rest of the
 * corridor takes the level of the flat corridor tiles next to it. Tiles the landing or an earlier route settled keep
 * their shape.
 */
function layRoute(
  { centerline, corridor }: GeographyRoute,
  {
    width,
    elevation,
    slopes,
    ladders,
  }: { width: number; elevation: number[]; slopes: number[]; ladders: Tile[] },
  terrain: readonly TerrainCell[],
  settled: Set<number>,
) {
  const flatAt = (cell: number, level: number) =>
    cell >= 0 &&
    cell < elevation.length &&
    terrain[cell] !== 0 &&
    elevation[cell] === level &&
    slopes[cell] === islandSlope.flat;
  const sameRow = (a: number, b: number) => Math.floor(a / width) === Math.floor(b / width);
  const ladderFits = (foot: number, level: number) =>
    [foot - 1, foot, foot + 1].every((cell) => sameRow(cell, foot) && flatAt(cell, level)) &&
    [foot + width - 1, foot + width, foot + width + 1, foot + 2 * width].every(
      (cell) => (cell === foot + 2 * width || sameRow(cell, foot + width)) && flatAt(cell, level + 1),
    );
  const cells = centerline.map((point) => tileIndex(point, width));
  const lanes = new Set(corridor.map((point) => tileIndex(point, width)));
  const open = (cell: number) => !settled.has(cell) && terrain[cell] !== 0;
  const shape = (cell: number, level: number, slope: number, step: number) => {
    elevation[cell] = level;
    slopes[cell] = slope;
    settled.add(cell);
    // Across a step east or west the lanes lie north and south; across a step north or south, east and west.
    for (const across of Math.abs(step) === 1 ? [width, -width] : [1, -1])
      for (let lane = cell + across; lanes.has(lane) && open(lane); lane += across) {
        if (Math.abs(across) === 1 && Math.floor(lane / width) !== Math.floor(cell / width)) break;
        elevation[lane] = level;
        slopes[lane] = slope;
        settled.add(lane);
      }
  };
  if (!cells.length) return;
  // A route that starts next to settled ground, such as the landing beside its exit, starts from that ground.
  if (open(cells[0])) {
    const x = cells[0] % width;
    const from = [x > 0 ? cells[0] - 1 : -1, x < width - 1 ? cells[0] + 1 : -1, cells[0] - width, cells[0] + width]
      .find((neighbor) => settled.has(neighbor) && slopes[neighbor] === islandSlope.flat);
    if (from === undefined) shape(cells[0], elevation[cells[0]], islandSlope.flat, 0);
    else cells.unshift(from);
  }
  let level = elevation[cells[0]];
  for (let i = 1; i < cells.length; i++) {
    const cell = cells[i];
    const step = cell - cells[i - 1];
    if (!open(cell)) {
      // Walk on at the height where the settled tile is left, at the middle of its far edge. Crossing a ramp sideways
      // leaves it partway up; levels are whole, so the route goes on at the ramp's lower level.
      const x = step === 1 ? 1 : step === -1 ? 0 : 0.5;
      const y = step === width ? 1 : step === -width ? 0 : 0.5;
      level = Math.floor(heightAt(elevation, slopes, cell, x, y));
      continue;
    }
    const target = elevation[cell];
    if (target === level) {
      shape(cell, level, islandSlope.flat, step);
      continue;
    }
    const up = target > level;
    // A ramp rises towards its high side: ahead when climbing, behind when descending.
    const rise = up ? step : -step;
    const low = up ? level : level - 1;
    if (rise === 1 || rise === -1) {
      shape(cell, low, rise === 1 ? islandSlope.risesEast : islandSlope.risesWest, step);
      level += up ? 1 : -1;
      continue;
    }
    const second = cells[i + 1];
    if (rise === width && second === cell + step && open(second)) {
      shape(cell, low, up ? islandSlope.risesNorthLower : islandSlope.risesNorthUpper, step);
      shape(second, low, up ? islandSlope.risesNorthUpper : islandSlope.risesNorthLower, step);
      level += up ? 1 : -1;
      i++;
      continue;
    }
    const foot = up ? cells[i - 1] : cell;
    if (rise === width && Math.abs(target - level) === 1 && ladderFits(foot, low)) {
      shape(cell, target, islandSlope.flat, step);
      ladders.push({ x: foot % width, y: Math.floor(foot / width) });
      level = target;
      continue;
    }
    shape(cell, level, islandSlope.flat, step);
  }
  // Corridor tiles away from the centerline, as at its bends, join the flat corridor next to them.
  for (let changed = true; changed; ) {
    changed = false;
    for (const cell of lanes) {
      if (!open(cell)) continue;
      const x = cell % width;
      const next = [x > 0 ? cell - 1 : -1, x < width - 1 ? cell + 1 : -1, cell - width, cell + width].find(
        (neighbor) =>
          lanes.has(neighbor) && settled.has(neighbor) && slopes[neighbor] === islandSlope.flat,
      );
      if (next === undefined) continue;
      elevation[cell] = elevation[next];
      settled.add(cell);
      changed = true;
    }
  }
}

/**
 * Turns the land's relief into broad terraces, like Unity's world generator: a one-tile strip or notch takes the level on
 * both sides of it, and plateaus (edge-connected land of one level) smaller than the minimum take the most common land
 * level around them. Water keeps its depth. Repeats until nothing changes.
 */
function formTerraces(elevation: number[], width: number, height: number, minimumPlateau: number) {
  if (minimumPlateau === 0) return;
  const land = (cell: number) => elevation[cell] >= 0;
  let changed = true;
  for (let pass = 0; changed && pass < 16; pass++) {
    changed = false;
    elevation.forEach((level, cell) => {
      if (!land(cell)) return;
      const x = cell % width;
      const across = [
        x > 0 && x < width - 1 ? [cell - 1, cell + 1] : undefined,
        cell >= width && cell + width < width * height ? [cell - width, cell + width] : undefined,
      ];
      for (const sides of across) {
        if (!sides || !land(sides[0]) || elevation[sides[0]] !== elevation[sides[1]]) continue;
        if (elevation[sides[0]] === level) continue;
        elevation[cell] = elevation[sides[0]];
        changed = true;
        return;
      }
    });

    const plateau = elevation.map(() => false);
    elevation.forEach((level, start) => {
      if (!land(start) || plateau[start]) return;
      const members = [start];
      const around = new Map<number, number>();
      plateau[start] = true;
      for (const cell of members)
        for (const next of adjacentIslandCells(cell, width, height)) {
          if (!land(next)) continue;
          if (elevation[next] !== level) around.set(elevation[next], (around.get(elevation[next]) ?? 0) + 1);
          else if (!plateau[next]) {
            plateau[next] = true;
            members.push(next);
          }
        }
      if (members.length >= minimumPlateau || around.size === 0) return;
      const [target] = [...around].reduce((best, entry) => (entry[1] > best[1] ? entry : best));
      for (const cell of members) elevation[cell] = target;
      changed = true;
    });
  }
}

export function islandGroundMoisture(width: number, height: number, seed: number) {
  const sample = noiseField(width, height, 9, randomStream(seed, 'ground-moisture'));
  return Array.from({ length: width * height }, (_, cell) =>
    sample({ x: cell % width, y: Math.floor(cell / width) }));
}

export function islandGroundCoverGrid(
  width: number,
  height: number,
  elevation: readonly number[],
  settings: Settings,
  seed: number,
) {
  const moisture = islandGroundMoisture(width, height, seed);
  const dryThreshold = settings.climate === 'dry' ? 0.62 : 0.18;
  const beach = islandBeach(width, height, elevation, settings.beachWidth, seed);
  return elevation.map((level, cell) => {
    if (level < 0) return level >= -2 ? 'shallows' : 'sea';
    if (beach.has(cell) || (level === 0 && settings.sandyLowland)) return 'sand';
    // Cliff edges keep the ground around them; the game draws cliffs from the relief.
    if (settings.relief > 2 && level >= settings.relief * 0.85) return 'rock';
    const dry = moisture[cell] - level * 0.012 < dryThreshold;
    return dry ? 'dry-grass' : 'grass';
  });
}

/**
 * The sand along the coast: land at sea level within the beach width of the water, counted in steps over land at sea
 * level, so a beach ends at the foot of a cliff. The width varies smoothly along the coast between the narrowest and
 * the widest, so beaches widen and narrow instead of running as an even band.
 */
function islandBeach(
  width: number,
  height: number,
  elevation: readonly number[],
  { min, max }: Settings['beachWidth'],
  seed: number,
) {
  const reach = noiseField(width, height, 8, randomStream(seed, 'beach-width'));
  const steps = new Map<number, number>();
  const queue: number[] = [];
  elevation.forEach((level, cell) => {
    if (level === 0 && adjacentIslandCells(cell, width, height).some((next) => elevation[next] < 0)) {
      steps.set(cell, 1);
      queue.push(cell);
    }
  });
  for (const cell of queue)
    for (const next of adjacentIslandCells(cell, width, height))
      if (elevation[next] === 0 && !steps.has(next)) {
        steps.set(next, steps.get(cell)! + 1);
        queue.push(next);
      }
  const beach = new Set<number>();
  for (const [cell, step] of steps) {
    const allowed = min + Math.round(reach({ x: cell % width, y: Math.floor(cell / width) }) * (max - min));
    if (step <= allowed) beach.add(cell);
  }
  return beach;
}
