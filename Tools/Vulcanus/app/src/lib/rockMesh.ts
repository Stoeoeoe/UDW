import type { Map as GameMap } from '../types/schema';
import { CELLS_PER_TILE } from './groundWeights';
import { heightAt } from './islandRelief';
import { groundTexels, TEXELS_PER_TILE } from './rockHeights';
import type { RockType } from './rockTypes';
import { useTerrainStore } from '../store/useTerrainStore';

/** Rock surface points per tile each way. */
export const ROCK_GRID = 8;
/** The painted shape's slope (rise per tile across) where layers start to show, and where they show fully. */
const LAYERS_FROM = 0.6;
const LAYERS_FULL = 1.4;
/** Rock whose painted shape rises more than this per tile across shows as rock, not as the ground painted on it. */
const STEEP = 1;

/**
 * A map's rock as a ragged surface on a grid of `ROCK_GRID` points per tile, from the south-west. The painted rock
 * heights, smoothed between cells, make the shape; where it is steep it breaks into horizontal layers with wandering
 * edges and small crags, as its rock type shapes them. Every map builds the same rock each time: the noise is seeded by
 * the map's id.
 */
export interface RockSurface {
  type: RockType;
  /** Points across and north: `ROCK_GRID` per tile, plus one. */
  columns: number;
  rows: number;
  /** Each point's height in tiles: the rock's where it stands above the ground, else the ground's. */
  heights: Float32Array;
  /** 1 where the point is rock. */
  rock: Uint8Array;
  /**
   * 1 where the point lies on a broad gentle top, which shows the ground painted there: judged on the shape as painted,
   * before the ragged detail, gentle and standing at least a layer above land.
   */
  broadTop: Uint8Array;
  /** How far each point's layers are shifted up, in tiles: a point's place in its layer is its height plus this. */
  wander: Float32Array;
  /** How fully each point is broken into layers, from 0 to 1. */
  layered: Float32Array;
}

const surfaces = new WeakMap<object, { type: RockType; surface: RockSurface | null }>();

/**
 * The map's rock surface, or null when it has none; built once per relief and rock type. The rock is the terrain
 * palette's first rock type, so a map with rock needs the palette loaded.
 */
export function rockSurface(map: GameMap): RockSurface | null {
  const relief = map.relief;
  if (!relief?.rockHeights) return null;
  const type = useTerrainStore.getState().palette?.rockTypes?.[0];
  if (!type) throw new Error(`Map '${map.id}' has rock, but the terrain palette is not loaded or lists no rock type.`);
  let built = surfaces.get(relief);
  if (built?.type !== type) surfaces.set(relief, built = { type, surface: buildRockSurface(map, type) });
  return built.surface;
}

/** The rock's height at a map point in tiles from the south-west, between the grid's points; NaN where no rock is. */
export function rockHeightAt(surface: RockSurface, x: number, north: number): number {
  const u = Math.min(Math.max(x * ROCK_GRID, 0), surface.columns - 1.001);
  const v = Math.min(Math.max(north * ROCK_GRID, 0), surface.rows - 1.001);
  const [column, row] = [Math.floor(u), Math.floor(v)];
  const corners = [row * surface.columns + column, row * surface.columns + column + 1,
    (row + 1) * surface.columns + column, (row + 1) * surface.columns + column + 1];
  if (!corners.some((corner) => surface.rock[corner])) return NaN;
  const [a, b, c, d] = corners.map((corner) => surface.heights[corner]);
  const [fu, fv] = [u - column, v - row];
  return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv;
}

function buildRockSurface(map: GameMap, type: RockType): RockSurface | null {
  const { layerHeight, ledge, layerWander, warp, crags } = type;
  const { width, height } = map;
  const relief = map.relief!;
  const rockHeights = relief.rockHeights!;
  const ground = groundTexels(relief, width, height);
  const cellsWide = width * CELLS_PER_TILE;
  const cellsHigh = height * CELLS_PER_TILE;
  // Each cell's top, row-major from the south: its rock where that stands above the ground, else the ground's; and
  // how far its rock stands above the ground.
  const tops = new Float32Array(cellsWide * cellsHigh);
  const excess = new Float32Array(cellsWide * cellsHigh);
  let any = false;
  for (let cy = 0; cy < cellsHigh; cy++)
    for (let cx = 0; cx < cellsWide; cx++) {
      const stored = (cellsHigh - 1 - cy) * cellsWide + cx;
      const tile = Math.floor(cy / CELLS_PER_TILE) * width + Math.floor(cx / CELLS_PER_TILE);
      const above = rockHeights[stored] - ground[stored];
      const index = cy * cellsWide + cx;
      if (above > 0) any = true;
      excess[index] = Math.max(0, above) / TEXELS_PER_TILE;
      tops[index] = above > 0 ? rockHeights[stored] / TEXELS_PER_TILE
        : relief.levels[tile] < 0 ? SEA_TOP : ground[stored] / TEXELS_PER_TILE;
    }
  if (!any) return null;

  // A field between the cells' centres, as a grid point's value.
  const between = (field: Float32Array, column: number, row: number) => {
    const u = Math.min(Math.max((column / ROCK_GRID) * CELLS_PER_TILE - 0.5, 0), cellsWide - 1);
    const v = Math.min(Math.max((row / ROCK_GRID) * CELLS_PER_TILE - 0.5, 0), cellsHigh - 1);
    const [x0, y0] = [Math.floor(u), Math.floor(v)];
    const [x1, y1] = [Math.min(x0 + 1, cellsWide - 1), Math.min(y0 + 1, cellsHigh - 1)];
    const [fu, fv] = [u - x0, v - y0];
    const at = (x: number, y: number) => field[y * cellsWide + x];
    return (at(x0, y0) * (1 - fu) + at(x1, y0) * fu) * (1 - fv) + (at(x0, y1) * (1 - fu) + at(x1, y1) * fu) * fv;
  };

  const columns = width * ROCK_GRID + 1;
  const rows = height * ROCK_GRID + 1;
  const seed = hashText(map.id);
  // The shape is read a little to one side of each point, so its outline is ragged, not the painted curve.
  const shape = new Float32Array(columns * rows);
  const reach = new Float32Array(columns * rows);
  // The shape as painted, unwarped: its slope decides where layers show and where the ground shows on top.
  const painted = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const [x, y] = [column / ROCK_GRID, row / ROCK_GRID];
      const across = column + warp * ROCK_GRID * fractalNoise(x * 0.9, y * 0.9, seed + 2);
      const along = row + warp * ROCK_GRID * fractalNoise(x * 0.9, y * 0.9, seed + 3);
      shape[row * columns + column] = between(tops, across, along);
      painted[row * columns + column] = between(tops, column, row);
      reach[row * columns + column] = between(excess, across, along);
    }

  const heights = new Float32Array(columns * rows);
  const rock = new Uint8Array(columns * rows);
  const broadTop = new Uint8Array(columns * rows);
  const wanders = new Float32Array(columns * rows);
  const layering = new Float32Array(columns * rows);
  const step = 1 / ROCK_GRID;
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const index = row * columns + column;
      const floor = groundAt(map, column * step, row * step);
      heights[index] = floor;
      if (reach[index] <= 0 || shape[index] <= floor) continue;
      const east = (painted[row * columns + Math.min(column + 1, columns - 1)]
        - painted[row * columns + Math.max(column - 1, 0)]) / (2 * step);
      const north = (painted[Math.min(row + 1, rows - 1) * columns + column]
        - painted[Math.max(row - 1, 0) * columns + column]) / (2 * step);
      const slope = Math.hypot(east, north);
      const tile = Math.min(Math.floor(row / ROCK_GRID), height - 1) * width + Math.min(Math.floor(column / ROCK_GRID), width - 1);
      // Over the sea there is no ground to show.
      broadTop[index] = Number(slope <= STEEP && between(excess, column, row) >= layerHeight && relief.levels[tile] >= 0);
      const [x, y] = [column * step, row * step];
      const layered = smoothstep(LAYERS_FROM, LAYERS_FULL, slope);
      const wander = fractalNoise(x * 1.2, y * 1.2, seed) * layerWander * layerHeight;
      // Crags everywhere, shallower where the rock is thin, so its rim breaks up too.
      const ragged = layered * (layers(shape[index] + wander, layerHeight, ledge) - wander - shape[index])
        + Math.min(1, reach[index] * 2) * crags * fractalNoise(x * 2, y * 2, seed + 1)
      const top = shape[index] + ragged;
      wanders[index] = wander;
      layering[index] = layered;
      if (top <= floor + 1e-3) continue;
      heights[index] = top;
      rock[index] = 1;
    }
  return { type, columns, rows, heights, rock, broadTop, wander: wanders, layered: layering };
}

/** The sea's surface, as the game view's terrain draws it. */
const SEA_TOP = -1 / 16;

/** A height broken into layers: a ledge, then a riser up to the next layer. */
function layers(height: number, layerHeight: number, ledge: number) {
  const layer = Math.floor(height / layerHeight);
  const within = height / layerHeight - layer;
  return (layer + (within < ledge ? 0 : (within - ledge) / (1 - ledge))) * layerHeight;
}

/** The ground's top at a map point in tiles; on an edge between tiles, the higher one's, so rock never dips under a wall. */
function groundAt(map: GameMap, x: number, north: number) {
  const { width, height, relief } = map;
  const levels = relief!.levels;
  const columns = Number.isInteger(x) ? [x - 1, x] : [Math.floor(x)];
  const rows = Number.isInteger(north) ? [north - 1, north] : [Math.floor(north)];
  let top = -Infinity;
  for (const column of columns)
    for (const row of rows) {
      if (column < 0 || row < 0 || column >= width || row >= height) continue;
      const tile = row * width + column;
      const value = levels[tile] < 0 ? SEA_TOP
        : heightAt(levels, relief!.slopes, tile, Math.min(1, x - column), Math.min(1, north - row));
      top = Math.max(top, value);
    }
  return top;
}

const smoothstep = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** Value noise from -1 to 1 over three octaves. */
function fractalNoise(x: number, y: number, seed: number) {
  let sum = 0;
  let amplitude = 0.55;
  for (let octave = 0; octave < 3; octave++) {
    sum += amplitude * valueNoise(x, y, seed + octave * 101);
    x *= 2.03;
    y *= 2.03;
    amplitude /= 2;
  }
  return sum;
}

function valueNoise(x: number, y: number, seed: number) {
  const [x0, y0] = [Math.floor(x), Math.floor(y)];
  const fx = x - x0;
  const fy = y - y0;
  const [u, v] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)];
  const corner = (cx: number, cy: number) => lattice(cx, cy, seed);
  return (corner(x0, y0) * (1 - u) + corner(x0 + 1, y0) * u) * (1 - v)
    + (corner(x0, y0 + 1) * (1 - u) + corner(x0 + 1, y0 + 1) * u) * v;
}

/** A lattice point's value from -1 to 1. */
function lattice(x: number, y: number, seed: number) {
  let hash = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return ((hash ^ (hash >>> 16)) >>> 0) / 0x7fffffff - 1;
}

function hashText(text: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  return hash;
}
