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
/** How far rock types blend where they meet: each type's cells are spread by two box blurs this many cells wide. */
const BLEND_CELLS = 2;

/**
 * A map's rock as a ragged surface on a grid of `ROCK_GRID` points per tile, from the south-west. The painted rock
 * heights, smoothed between cells, make the shape; where it is steep it breaks into horizontal layers with wandering
 * edges and small crags, as its cells' rock types shape them; where types meet, their shapes and art blend over about
 * a tile. Every map builds the same rock each time: the noise is seeded by the map's id.
 */
export interface RockSurface {
  /** The rock types the map's rock is made of, in the order `weights` and `wander` hold them. */
  types: RockType[];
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
  /** Each point's share of each type, `types.length` values per point, summing to 1 where the point is rock. */
  weights: Float32Array;
  /**
   * How far each point's layers are shifted up for each type, in tiles, `types.length` values per point: a point's place
   * in a type's layers is its height plus this.
   */
  wander: Float32Array;
  /** How fully each point is broken into layers, from 0 to 1. */
  layered: Float32Array;
}

const surfaces = new WeakMap<object, { listed: RockType[]; surface: RockSurface | null }>();

/**
 * The map's rock surface, or null when it has none; built once per relief and list of rock types. The types come from
 * the terrain palette, so a map with rock needs the palette loaded.
 */
export function rockSurface(map: GameMap): RockSurface | null {
  const relief = map.relief;
  if (!relief?.rockHeights) return null;
  const listed = useTerrainStore.getState().palette?.rockTypes;
  if (!listed) throw new Error(`Map '${map.id}' has rock, but the terrain palette is not loaded.`);
  let built = surfaces.get(relief);
  if (built?.listed !== listed) surfaces.set(relief, built = { listed, surface: buildRockSurface(map, listed) });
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

function buildRockSurface(map: GameMap, listed: RockType[]): RockSurface | null {
  const { width, height } = map;
  const relief = map.relief!;
  const rockHeights = relief.rockHeights!;
  const cellTypes = relief.rockTypes!;
  const types = [...new Set(cellTypes.filter(Boolean))].map((id) => {
    const type = listed.find((entry) => entry.id === id);
    if (!type) throw new Error(`Map '${map.id}' has rock of type '${id}', which the terrain palette does not list.`);
    return type;
  });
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
  // Each type's share of each cell, row-major from the south like the tops, spread so types blend where they meet.
  const shares = types.map(({ id }) => {
    const share = new Float32Array(cellsWide * cellsHigh);
    for (let cy = 0; cy < cellsHigh; cy++)
      for (let cx = 0; cx < cellsWide; cx++)
        if (cellTypes[(cellsHigh - 1 - cy) * cellsWide + cx] === id) share[cy * cellsWide + cx] = 1;
    if (types.length > 1) for (let pass = 0; pass < 2; pass++) boxBlur(share, cellsWide, cellsHigh, BLEND_CELLS);
    return share;
  });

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
  const count = types.length;
  // Each type's share at a point, given in grid steps, written into `into` from `offset` where any type is there;
  // whether one is.
  const found = new Float32Array(count);
  const shareAt = (column: number, row: number, into: Float32Array, offset: number) => {
    let sum = 0;
    for (let t = 0; t < count; t++) sum += found[t] = between(shares[t], column, row);
    if (sum > 0) for (let t = 0; t < count; t++) into[offset + t] = found[t] / sum;
    return sum > 0;
  };
  const seed = hashText(map.id);
  const step = 1 / ROCK_GRID;
  // The shape is read a little to one side of each point, so its outline is ragged, not the painted curve.
  const shape = new Float32Array(columns * rows);
  const reach = new Float32Array(columns * rows);
  // The shape as painted, unwarped: its slope decides where layers show and where the ground shows on top.
  const painted = new Float32Array(columns * rows);
  // Each point's types, as read where its shape is read, so they follow its outline; away from all rock, as read at the
  // point; away from that too, nothing that shows, so an even share.
  const weights = new Float32Array(columns * rows * count);
  const wanders = new Float32Array(columns * rows * count);
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const index = row * columns + column;
      const offset = index * count;
      const [x, y] = [column * step, row * step];
      if (!shareAt(column, row, weights, offset)) weights.fill(1 / count, offset, offset + count);
      let warp = 0;
      for (let t = 0; t < count; t++) warp += weights[offset + t] * types[t].warp;
      const across = column + warp * ROCK_GRID * fractalNoise(x * 0.9, y * 0.9, seed + 2);
      const along = row + warp * ROCK_GRID * fractalNoise(x * 0.9, y * 0.9, seed + 3);
      shape[index] = between(tops, across, along);
      painted[index] = between(tops, column, row);
      reach[index] = between(excess, across, along);
      shareAt(across, along, weights, offset);
      const noise = fractalNoise(x * 1.2, y * 1.2, seed);
      for (let t = 0; t < count; t++) wanders[offset + t] = noise * types[t].layerWander * types[t].layerHeight;
    }

  const heights = new Float32Array(columns * rows);
  const rock = new Uint8Array(columns * rows);
  const broadTop = new Uint8Array(columns * rows);
  const layering = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const index = row * columns + column;
      const offset = index * count;
      const floor = groundAt(map, column * step, row * step);
      heights[index] = floor;
      if (reach[index] <= 0 || shape[index] <= floor) continue;
      const east = (painted[row * columns + Math.min(column + 1, columns - 1)]
        - painted[row * columns + Math.max(column - 1, 0)]) / (2 * step);
      const north = (painted[Math.min(row + 1, rows - 1) * columns + column]
        - painted[Math.max(row - 1, 0) * columns + column]) / (2 * step);
      const slope = Math.hypot(east, north);
      const layered = smoothstep(LAYERS_FROM, LAYERS_FULL, slope);
      // Each type breaks the shape into its own layers; where types meet, the breaks blend by share.
      let layerHeight = 0;
      let crags = 0;
      let broken = 0;
      for (let t = 0; t < count; t++) {
        const { layerHeight: typeLayer, ledge, crags: typeCrags } = types[t];
        const [weight, wander] = [weights[offset + t], wanders[offset + t]];
        layerHeight += weight * typeLayer;
        crags += weight * typeCrags;
        broken += weight * (layers(shape[index] + wander, typeLayer, ledge) - wander - shape[index]);
      }
      const tile = Math.min(Math.floor(row / ROCK_GRID), height - 1) * width + Math.min(Math.floor(column / ROCK_GRID), width - 1);
      // Over the sea there is no ground to show.
      broadTop[index] = Number(slope <= STEEP && between(excess, column, row) >= layerHeight && relief.levels[tile] >= 0);
      const [x, y] = [column * step, row * step];
      // Crags everywhere, shallower where the rock is thin, so its rim breaks up too.
      const ragged = layered * broken + Math.min(1, reach[index] * 2) * crags * fractalNoise(x * 2, y * 2, seed + 1);
      const top = shape[index] + ragged;
      layering[index] = layered;
      if (top <= floor + 1e-3) continue;
      heights[index] = top;
      rock[index] = 1;
    }
  return { types, columns, rows, heights, rock, broadTop, weights, wander: wanders, layered: layering };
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

/** Averages each cell of a row-major field with those up to `radius` cells away across, then north, in place. */
function boxBlur(field: Float32Array, wide: number, high: number, radius: number) {
  const line = new Float32Array(Math.max(wide, high));
  const pass = (count: number, lines: number, at: (line: number, position: number) => number) => {
    for (let l = 0; l < lines; l++) {
      for (let p = 0; p < count; p++) line[p] = field[at(l, p)];
      for (let p = 0; p < count; p++) {
        let sum = 0;
        let taken = 0;
        for (let q = Math.max(0, p - radius); q <= Math.min(count - 1, p + radius); q++, taken++) sum += line[q];
        field[at(l, p)] = sum / taken;
      }
    }
  };
  pass(wide, high, (row, column) => row * wide + column);
  pass(high, wide, (column, row) => row * wide + column);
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
