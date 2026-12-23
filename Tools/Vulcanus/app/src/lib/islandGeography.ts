import { searchGrid } from './gridPathSearch';
import type { IslandInstance, Tile } from './islandPlanningModel';

export interface GeographyRequirement {
  request: string;
  land: Tile[];
  water: Tile[];
  dirt: Tile[];
}

export interface GeographyInput {
  width: number;
  height: number;
  requirements: GeographyRequirement[];
  connections: GeographyConnection[];
  blockedLand: ReadonlySet<number>;
  random: () => number;
  coastField?: (tile: Tile) => number;
}

export type TerrainCell = 0 | 1 | 2;
export interface GeographyConnection {
  from: Tile;
  to: Tile[] | 'open-water';
  surface: 'land' | 'water' | 'dirt';
  width: number;
  routing?: 'shortest' | 'winding';
}

export interface GeographyRoute {
  centerline: Tile[];
  corridor: Tile[];
}

export type GeographyAdapter = (input: GeographyInput) => {
  terrain: TerrainCell[];
  routes: (GeographyRoute | undefined)[];
};

export function tileIndex({ x, y }: Tile, width: number): number {
  return y * width + x;
}

export function walkingBlockers(instances: IslandInstance[], width: number) {
  return new Set(
    instances
      .filter(({ blocksWalking }) => blocksWalking)
      .flatMap(({ footprint, anchor }) => (footprint.length ? footprint : [anchor]))
      .map((point) => tileIndex(point, width)),
  );
}

export function randomStream(seed: number, key: string) {
  let state = seed;
  for (const character of key) state = Math.imul(state ^ character.charCodeAt(0), 16777619);
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function noiseField(width: number, height: number, spacing: number, random: () => number) {
  const columns = Math.ceil(width / spacing) + 1;
  const rows = Math.ceil(height / spacing) + 1;
  const values = Array.from({ length: columns * rows }, () => random());
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  return ({ x, y }: Tile) => {
    const column = Math.floor(x / spacing);
    const row = Math.floor(y / spacing);
    const i = row * columns + column;
    const u = smooth(x / spacing - column);
    const v = smooth(y / spacing - row);
    return mix(
      mix(values[i], values[i + 1], u),
      mix(values[i + columns], values[i + columns + 1], u),
      v,
    );
  };
}

export function isMapEdge({ x, y }: Tile, width: number, height: number) {
  return x === 0 || y === 0 || x === width - 1 || y === height - 1;
}

/** What a direct land route's diagonal step costs, against 1 for a straight step and about 1.41 for its true length. */
const DiagonalStep = 1.6;

export const generateGeography: GeographyAdapter = ({
  width,
  height,
  requirements,
  connections,
  blockedLand,
  random,
  coastField,
}) => {
  const centerX = width * 0.5;
  const centerY = height * 0.5;
  const radiusX = width * (0.32 + random() * 0.1);
  const radiusY = height * (0.32 + random() * 0.1);
  const baseField = noiseField(width, height, 10, random);
  const broad = coastField ?? baseField;
  const detail = noiseField(width, height, 4, random);
  const index = (point: Tile) => tileIndex(point, width);
  const land = requirements.flatMap(({ land, dirt }) => [...land, ...dirt]);
  const landPins = new Set(land.map(index));
  const waterPins = new Set(requirements.flatMap(({ water }) => water.map(index)));
  const terrain: TerrainCell[] = [];
  const edge: Tile[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const point = { x, y };
      if (isMapEdge(point, width, height)) {
        terrain.push(0);
        edge.push(point);
        continue;
      }
      const dx = (x - centerX) / radiusX;
      const dy = (y - centerY) / radiusY;
      const base = (1 - Math.hypot(dx, dy)) * Math.min(radiusX, radiusY);
      const variation = (broad(point) - 0.5) * 8 + (detail(point) - 0.5) * 2;
      const influence = land.reduce(
        (best, point) => Math.max(best, 2.5 - Math.hypot(x - point.x, y - point.y)),
        -Infinity,
      );
      terrain.push(Math.max(base + variation, influence) >= 0 ? 1 : 0);
    }
  }
  for (const requirement of requirements) {
    for (const point of requirement.water) terrain[tileIndex(point, width)] = 0;
  }
  for (const requirement of requirements) {
    for (const point of requirement.dirt) {
      const index = tileIndex(point, width);
      if (terrain[index] === 1) terrain[index] = 2;
    }
  }
  const walking = new Set<number>();
  const routes = connections.map(({ from, to, surface, width: span, routing }) => {
    const water = surface === 'water';
    const targets = (to === 'open-water' ? edge : to).map(index);
    const canUse = (point: Tile) => {
      const cell = index(point);
      return water
        ? !landPins.has(cell) && !walking.has(cell)
        : !waterPins.has(cell) && !blockedLand.has(cell) && !isMapEdge(point, width, height);
    };
    if (!canUse(from)) return;
    const targetsSet = new Set(targets);
    // Direct routes pay a premium on diagonals, so they run straight where that is nearly as short; winding routes,
    // which already wander by their cost field, take diagonals at their true length.
    const diagonalStep = routing === 'winding' ? Math.SQRT2 : DiagonalStep;
    const path = searchGrid(
      [from.x, from.y],
      width,
      height,
      (x, y) => {
        const point = { x, y };
        if (!canUse(point)) return Infinity;
        const cell = index(point);
        const reshaping = (terrain[cell] === 0) !== water;
        if (routing === 'shortest') return 1 + (reshaping ? 8 : 0);
        const broadWeight = routing === 'winding' ? 5 : 3;
        const detailWeight = routing === 'winding' ? 1.3 : 1;
        return (
          (walking.has(cell) && !water ? 1 : 2) +
          broad(point) * broadWeight +
          detail(point) * detailWeight +
          (reshaping ? 8 : 0)
        );
      },
      (cell) => targetsSet.has(cell),
      (x, y) =>
        to === 'open-water'
          ? Math.min(x, y, width - 1 - x, height - 1 - y)
          : to.reduce((minimum, point) => {
              const dx = Math.abs(x - point.x);
              const dy = Math.abs(y - point.y);
              // On land a diagonal step stands in for two straight ones.
              const diagonal = water ? 0 : Math.min(dx, dy);
              return Math.min(minimum, dx + dy - diagonal * (2 - diagonalStep));
            }, Infinity),
      // Land routes may step diagonally, so they cut across in long diagonal runs instead of turning in L shapes.
      !water,
      diagonalStep,
    );
    if (!path) return;
    // A diagonal step becomes two straight steps, so routes still walk one tile at a time.
    const centerline: Tile[] = [];
    for (const cell of path.cells) {
      const point = { x: cell % width, y: Math.floor(cell / width) };
      const last = centerline[centerline.length - 1];
      if (last && last.x !== point.x && last.y !== point.y) centerline.push({ x: point.x, y: last.y });
      centerline.push(point);
    }
    const corridor = new Map<number, Tile>();
    for (const point of centerline) {
      for (let dy = -Math.floor(span / 2); dy < Math.ceil(span / 2); dy++) {
        for (let dx = -Math.floor(span / 2); dx < Math.ceil(span / 2); dx++) {
          const cell = { x: point.x + dx, y: point.y + dy };
          if (cell.x < 0 || cell.y < 0 || cell.x >= width || cell.y >= height || !canUse(cell))
            continue;
          corridor.set(index(cell), cell);
        }
      }
    }
    for (const cell of corridor.keys()) {
      if (water) {
        terrain[cell] = 0;
        waterPins.add(cell);
      } else {
        terrain[cell] = surface === 'dirt' ? 2 : terrain[cell] || 1;
        walking.add(cell);
      }
    }
    return { centerline, corridor: [...corridor.values()] };
  });
  return { terrain, routes };
};
