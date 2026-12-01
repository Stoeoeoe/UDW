import { noiseField, randomStream, tileIndex, type TerrainCell } from './islandGeography';
import type { IslandIntent, IslandLandform, Tile } from './islandPlanningModel';

type Settings = NonNullable<IslandIntent['geography']>;
const walkableRise = 1;

export function isCliffShore(landLevel: number) {
  return landLevel > walkableRise;
}

export function isCliffEdge(elevation: readonly number[] | undefined, a: number, b: number) {
  return elevation !== undefined && Math.abs(elevation[a] - elevation[b]) > walkableRise;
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
  ridge: IslandLandform,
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
  corridors,
  random,
  seed,
  landforms,
}: {
  width: number;
  height: number;
  terrain: TerrainCell[];
  settings: Settings;
  landing: Tile[];
  corridors: Tile[];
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
    return Math.round(settings.relief * inland * (0.3 + 0.7 * ridge));
  });

  const landingCells = landing.map((point) => tileIndex(point, width));
  const reserved = new Set([...landingCells, ...corridors.map((point) => tileIndex(point, width))]);
  for (const ridge of landforms) {
    if (!ridge.enabled) continue;
    const profile = islandRidgeProfile(ridge, width, height, seed);
    elevation.forEach((level, cell) => {
      if (level < 0 || level >= ridge.height || reserved.has(cell)) return;
      elevation[cell] = Math.round(level + (ridge.height - level) * profile(cell));
    });
  }
  formTerraces(elevation, width, height, settings.minimumPlateau);
  for (const cell of landingCells) if (terrain[cell] !== 0) elevation[cell] = 0;
  // Lower only the reserved walking land until neighboring corridor tiles meet the step limit.
  const ramps = [...reserved].filter((cell) => terrain[cell] !== 0);
  for (const cell of ramps) {
    const maxHeight = elevation[cell] + walkableRise;
    for (const next of neighbors(cell)) {
      if (!reserved.has(next) || elevation[next] <= maxHeight) continue;
      elevation[next] = maxHeight;
      ramps.push(next);
    }
  }
  return elevation;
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

export function islandGroundCoverGrid(
  width: number,
  height: number,
  elevation: readonly number[],
  settings: Settings,
  seed: number,
) {
  const moisture = noiseField(width, height, 9, randomStream(seed, 'ground-moisture'));
  const dryThreshold = settings.climate === 'dry' ? 0.62 : 0.18;
  return elevation.map((level, cell) =>
    islandGroundCover(
      cell,
      width,
      height,
      elevation,
      settings,
      moisture({ x: cell % width, y: Math.floor(cell / width) }) - level * 0.012 < dryThreshold,
    ),
  );
}

function islandGroundCover(
  cell: number,
  width: number,
  height: number,
  elevation: readonly number[],
  settings: Settings,
  dry: boolean,
) {
  const level = elevation[cell];
  if (level < 0) return level >= -2 ? 'shallows' : 'sea';
  const adjacent = adjacentIslandCells(cell, width, height);
  if (level <= 1 && adjacent.some((next) => elevation[next] < 0)) return 'sand';
  if (
    adjacent.some((next) =>
      elevation[next] < 0
        ? isCliffShore(level)
        : level > elevation[next] && isCliffEdge(elevation, cell, next),
    ) ||
    (settings.relief > 2 && level >= settings.relief * 0.85)
  )
    return 'rock';
  return dry ? 'dry-grass' : 'grass';
}
