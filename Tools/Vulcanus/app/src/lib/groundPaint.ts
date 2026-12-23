import { groundCellLevel, groundLevels } from './cliffLine';
import { CELLS_PER_TILE } from './groundWeights';

/**
 * The ground's art as Unity paints it (`GroundPainter`, `TerrainHeightField`, `MapTerrain`), ported exactly so the game
 * view shows the same texels: every value is worked in 32-bit floats as Unity works it, and the hashes are the same.
 * One texel per world texel (16 per tile), rows from the south. Built: materials (each cell's one or two materials,
 * rounded sand edges, the per-texel mix of a blend, ground keeping to its level), each material's tile art with its
 * weighted variants and variations, the rim tint where a material borders one stacked lower, pond beds and their
 * banks, and details scattered over each material; on maps with sea the seabed's shelf, each texel's distance inland,
 * shore variations, beach details and the exposed grass in the alpha; and roads: solid roads with their worn middles
 * and ruts, and patchy trails. Not yet: a material's patches, which no terrain file can set.
 */

export const TEXELS_PER_TILE = 16;
const TEXELS_PER_CELL = TEXELS_PER_TILE / CELLS_PER_TILE;
/** Unity's `TerrainMapStyle.Seed`. */
export const GROUND_SEED = 1;

/** Unity's `GroundMaterial`, in its order. */
export const GROUND_MATERIALS = [
  'Sand', 'Dirt', 'Mud', 'Gravel', 'Stone', 'ForestFloor', 'Grass', 'Cobblestone', 'Rock',
  'AshSand', 'AshDirt', 'ScorchedGrass', 'Basalt',
] as const;
const SAND = 0;
const MUD = 2;
const GRASS = 6;
/** `Scenery.SeaLevel`: texels below it are sea. */
const SEA_LEVEL = 1 - 1 / 16;
/** `Scenery.SeaShoreRange` and `ShoreSurf.AudibleRange`, in texels. */
const SEA_SHORE_RANGE = 96;
const INLAND_RANGE = 16 * 16;

/** A strip of tile art, one tile per 16 texels across, rows from the south as Unity reads a texture. */
export interface GroundArt {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export interface GroundVariation {
  art: GroundArt;
  tileWeights?: number[];
  patchSize: number;
  coverage: number;
  rule: string;
}

/** Details stamped over a material: a sheet of square stamps side by side. */
export interface GroundScatter {
  art: GroundArt;
  perTile: number;
  beachOnly?: boolean;
  edgeClearance: number;
  clumpSize: number;
  clumpAmount: number;
  rarity?: { weight: number }[];
}

/** A terrain surface as the painter needs it. */
export interface GroundSurface {
  material: string;
  mapTerrainIds: string[];
  edgePriority: number;
  art: GroundArt;
  tileWeights?: number[];
  variations: GroundVariation[];
  scatter: GroundScatter[];
}

export interface GroundPalette {
  surfaces: GroundSurface[];
  /** Texels from the coast over which the seabed rises to the beach. */
  beachSlope: number;
  /** `#rrggbb`. */
  rimTint: string;
  /** Optional low-frequency world-space tonal modulation (0 = off, e.g. 0.08–0.12) to break up tile repetition. */
  macroContrast?: number;
  /** Optional contact AO and subtle scree at cliff feet and raised ledges (0 = off, 1 = strong). */
  cliffGrounding?: number;
}

/** A road as Unity imports it (`MapImporter.ImportRoads`): points in tiles from the south-west, rounded to floats. */
export interface GroundRoad {
  points: readonly (readonly [number, number])[];
  width: number;
  terrainId: string;
  fadesIn: boolean;
  fadesOut: boolean;
  patchy: boolean;
}

/** A map path as Vulcanus stores it: points in tiles with y running south. */
interface MapPath {
  points: readonly (readonly number[])[];
  width?: number;
  tags?: readonly string[];
}

/**
 * The roads among a map's paths, as Unity imports them: paths tagged `island-road` with a `surface:` terrain (others
 * are trails drawn in the ground), turned to run north.
 */
export function groundRoads(paths: readonly MapPath[], mapHeight: number): GroundRoad[] {
  return paths.flatMap((path) => {
    const tags = path.tags ?? [];
    const surface = tags.find((tag) => tag.startsWith('surface:'));
    if (!tags.includes('island-road') || !surface) return [];
    if (path.points.length < 2 || !(Number(path.width) > 0)
      || path.points.some((point) => point.length !== 2 || !point.every(Number.isFinite)))
      throw new Error('A road needs two or more finite points and a positive width.');
    return [{
      points: path.points.map(([x, y]) => [f(x), f(mapHeight - f(y))] as const),
      width: f(path.width!),
      terrainId: surface.slice('surface:'.length),
      fadesIn: tags.includes('fades-in'),
      fadesOut: tags.includes('fades-out'),
      patchy: tags.includes('look:patchy'),
    }];
  });
}

/** The map as the painter needs it: tile orders as stored (relief from the south, ground weights from the north). */
export interface GroundSource {
  width: number;
  height: number;
  levels: readonly number[];
  /** The levels on their cells (`MapRelief.levelCells`), where cliffs run freely; without them the tiles shape the edges. */
  levelCells?: number[];
  slopes: readonly number[];
  ladders: readonly { x: number; y: number }[];
  moisture?: readonly number[];
  /** Each terrain's weight per cell, rows from the north. */
  weights: readonly { terrainId: string; weights: ArrayLike<number> }[];
  /** Each water layer's mask, a byte per texel (0 dry, else the pond), rows from the north. */
  ponds?: readonly ArrayLike<number>[];
  roads?: readonly GroundRoad[];
  /** 1 for each texel the map's rock covers, rows from the south: sea under it makes no beach. */
  rock?: Uint8Array | null;
}

const f = Math.fround;
const clamp = (value: number, min: number, max: number) => (value < min ? min : value > max ? max : value);
const lerp = (a: number, b: number, t: number) => f(a + f(f(b - a) * clamp(t, 0, 1)));
const smooth = (t: number) => f(f(t * t) * f(3 - f(2 * t)));

/** Unity's ground hash (`GroundPainter.Hash`, `World.hlsl` PixelHash), and with a seed `TerrainHeightField.Hash`. */
function hash(x: number, y: number, seed = 0): number {
  let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(seed, 83492791)) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 0x5bd1e995) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  return f((h & 0xffff) / 65535);
}

/** `GroundPainter.Noise`: value noise about `size` texels across, with half as much again at half the size. */
function noise(x: number, y: number, size: number, salt: number): number {
  return f(f(f(octave(x, y, size, salt) * 2) + octave(x, y, f(size / 2), salt)) / 3);
}

function octave(x: number, y: number, spacing: number, salt: number): number {
  const u = f(x / spacing);
  const v = f(y / spacing);
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const fx = smooth(f(u - x0));
  const fy = smooth(f(v - y0));
  const s = (Math.imul(salt, 7919) + Math.trunc(spacing)) | 0;
  return lerp(lerp(hash((x0 + s) | 0, y0), hash((x0 + 1 + s) | 0, y0), fx),
    lerp(hash((x0 + s) | 0, y0 + 1), hash((x0 + 1 + s) | 0, y0 + 1), fx), fy);
}

/** Texels of the world from `left, bottom`, rows from the south. */
interface TexelArea { left: number; bottom: number; width: number; height: number }

/** `noise` at every texel of an area, rows from the south. */
function noiseField(area: TexelArea, size: number, salt: number): Float32Array {
  const broad = octaveField(area, size, salt);
  const fine = octaveField(area, f(size / 2), salt);
  for (let i = 0; i < broad.length; i++) broad[i] = f(f(f(broad[i] * 2) + fine[i]) / 3);
  return broad;
}

/** `octave` at every texel of an area, hashing each point of its grid once. */
function octaveField({ left, bottom, width, height }: TexelArea, spacing: number, salt: number): Float32Array {
  const s = (Math.imul(salt, 7919) + Math.trunc(spacing)) | 0;
  const [firstX, firstY] = [Math.floor(f(left / spacing)), Math.floor(f(bottom / spacing))];
  const columns = Math.floor(f((left + width - 1) / spacing)) - firstX + 2;
  const rows = Math.floor(f((bottom + height - 1) / spacing)) - firstY + 2;
  const grid = new Float32Array(columns * rows);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) grid[j * columns + i] = hash((firstX + i + s) | 0, firstY + j);
  const gridX = new Int32Array(width);
  const acrossX = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const u = f((left + x) / spacing);
    gridX[x] = Math.floor(u) - firstX;
    acrossX[x] = smooth(f(u - Math.floor(u)));
  }
  const field = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const v = f((bottom + y) / spacing);
    const row = (Math.floor(v) - firstY) * columns;
    const fy = smooth(f(v - Math.floor(v)));
    for (let x = 0; x < width; x++) {
      const at = row + gridX[x];
      const fx = acrossX[x];
      field[y * width + x] = lerp(lerp(grid[at], grid[at + 1], fx), lerp(grid[at + columns], grid[at + columns + 1], fx), fy);
    }
  }
  return field;
}

const NOISE_DECILES = [0, 0.29, 0.356, 0.409, 0.456, 0.501, 0.546, 0.593, 0.645, 0.712, 1].map(f);

/** `GroundPainter.Threshold`: the noise value above which about `amount` of the ground lies. */
function threshold(amount: number): number {
  const position = f(clamp(f(1 - amount), 0, 1) * 10);
  const below = Math.min(Math.floor(position), 9);
  return lerp(NOISE_DECILES[below], NOISE_DECILES[below + 1], f(position - below));
}

/** `GroundPainter.Variant`: the variant of a material's tiles a world tile takes. */
function variant(tileX: number, tileY: number, material: number, variants: number): number {
  return Math.trunc(f(hash(tileX * 7 + material, tileY * 7 + material) * variants)) % variants;
}

function weightedVariant(tileX: number, tileY: number, material: number, variants: number, weights?: number[]): number {
  if (!weights?.length) return variant(tileX, tileY, material, variants);
  let roll = variant(tileX, tileY, material, weights.reduce((sum, weight) => sum + weight, 0));
  let chosen = 0;
  while (roll >= weights[chosen]) roll -= weights[chosen++];
  return chosen;
}

/** A variation's rule (`random`, or `height`, `shore` or `moisture` compared with a number), checked. */
function parseRule(rule: string) {
  if (rule === 'random') return null;
  const match = /^(height|shore|moisture)\s*([<>])\s*(\d+(?:\.\d+)?)$/.exec(rule);
  if (!match) throw new Error(`Invalid terrain variation rule '${rule}'.`);
  return { input: match[1] as 'height' | 'shore' | 'moisture', lessThan: match[2] === '<', threshold: f(Number(match[3])) };
}

/** `Mathf.RoundToInt`: halves round to even. */
function roundToInt(value: number): number {
  const floor = Math.floor(value);
  const rest = value - floor;
  return rest > 0.5 || (rest === 0.5 && floor % 2 !== 0) ? floor + 1 : floor;
}

const MBIG = 2147483647;
const MSEED = 161803398;

/** .NET's `System.Random` with a seed (Knuth's subtractive generator), which Unity's scatter draws from. */
class SeededRandom {
  private readonly seeds = new Int32Array(56);
  private inext = 0;
  private inextp = 21;

  constructor(seed: number) {
    let mj = MSEED - (seed === -2147483648 ? MBIG : Math.abs(seed));
    this.seeds[55] = mj;
    let mk = 1;
    let ii = 0;
    for (let i = 1; i < 55; i++) {
      if ((ii += 21) >= 55) ii -= 55;
      this.seeds[ii] = mk;
      mk = mj - mk;
      if (mk < 0) mk += MBIG;
      mj = this.seeds[ii];
    }
    for (let k = 1; k < 5; k++)
      for (let i = 1; i < 56; i++) {
        let n = i + 30;
        if (n >= 55) n -= 55;
        let value = this.seeds[i] - this.seeds[1 + n];
        if (value < 0) value += MBIG;
        this.seeds[i] = value;
      }
  }

  /** `Next(max)`: an integer from 0 up to `max`. */
  next(max: number): number {
    let a = this.inext + 1;
    if (a >= 56) a = 1;
    let b = this.inextp + 1;
    if (b >= 56) b = 1;
    let value = this.seeds[a] - this.seeds[b];
    if (value === MBIG) value--;
    if (value < 0) value += MBIG;
    this.seeds[a] = value;
    this.inext = a;
    this.inextp = b;
    return Math.trunc(value * (1 / MBIG) * max);
  }
}

/**
 * `ShoreDistances.Measure`: each texel's exact distance to the nearest texel on the other side of the sea level (to
 * land from the sea, or with `toOcean` to the open sea from land, which sea covered by `rock` is not), capped at the range.
 */
function shoreDistances(heights: Float32Array, width: number, height: number, range: number, toOcean: boolean,
  rock?: Uint8Array | null): Float32Array {
  const squared = new Float32Array(width * height);
  for (let i = 0; i < squared.length; i++) squared[i] = (heights[i] < SEA_LEVEL) === toOcean && !(toOcean && rock?.[i]) ? 0 : Infinity;
  const length = Math.max(width, height);
  const line = new Float32Array(length);
  const result = new Float32Array(length);
  const sites = new Int32Array(length);
  const bounds = new Float32Array(length + 1);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) line[y] = squared[y * width + x];
    distanceTransform(line, height, result, sites, bounds);
    for (let y = 0; y < height; y++) squared[y * width + x] = result[y];
  }
  for (let y = 0; y < height; y++) {
    line.set(squared.subarray(y * width, (y + 1) * width));
    distanceTransform(line, width, result, sites, bounds);
    squared.set(result.subarray(0, width), y * width);
  }
  for (let i = 0; i < squared.length; i++) squared[i] = Math.min(range, f(Math.sqrt(squared[i])));
  return squared;
}

/** The lower envelope of parabolas rooted at the finite samples (Felzenszwalb and Huttenlocher), as Unity works it. */
function distanceTransform(input: Float32Array, count: number, output: Float32Array, sites: Int32Array, bounds: Float32Array) {
  let k = -1;
  for (let q = 0; q < count; q++) {
    if (input[q] === Infinity) continue;
    let start = -Infinity;
    while (k >= 0) {
      const p = sites[k];
      start = f(f(f(input[q] + q * q) - f(input[p] + p * p)) / (2 * (q - p)));
      if (start > bounds[k]) break;
      k--;
    }
    k++;
    sites[k] = q;
    bounds[k] = k === 0 ? -Infinity : start;
    bounds[k + 1] = Infinity;
  }
  if (k < 0) {
    output.fill(Infinity, 0, count);
    return;
  }
  let j = 0;
  for (let q = 0; q < count; q++) {
    while (bounds[j + 1] < q) j++;
    const site = sites[j];
    output[q] = f((q - site) * (q - site) + input[site]);
  }
}

/** The map's levels as Unity lifts them: the seabed at 0, land from 1. */
interface Maps {
  width: number;
  height: number;
  levels: Int32Array;
  slopes: readonly number[];
  sea: Uint8Array;
  ladders: readonly { x: number; y: number }[];
  moisture?: readonly number[];
  top: number;
  /**
   * For each quad of four tiles, by its south-west tile from (-1, -1): whether one is a ramp, or a ladder's foot or the
   * cliff above it, where outlines keep to the tile edges.
   */
  straight: Uint8Array;
  /** The level of the drawn ground at each of a tile's pixels (`cliffLine`), or null where the tile is all one. */
  cliffs?: (tileX: number, tileY: number) => Uint8Array | null;
  /** The level of the drawn ground at a cell's centre, rows from the south, lifted like `levels`. */
  cellLevel?: (cx: number, cy: number) => number;
}

function liftMaps(source: GroundSource): Maps {
  const levels = Int32Array.from(source.levels, (level) => Math.max(0, level + 1));
  const { width, height, slopes, ladders } = source;
  const straight = new Uint8Array((width + 1) * (height + 1));
  for (let y0 = -1; y0 < height; y0++)
    for (let x0 = -1; x0 < width; x0++) {
      let near = ladders.some((ladder) => x0 >= ladder.x - 1 && x0 <= ladder.x && y0 >= ladder.y - 1 && y0 <= ladder.y + 1);
      for (let dy = 0; dy <= 1 && !near; dy++)
        for (let dx = 0; dx <= 1 && !near; dx++)
          near = slopes[clamp(y0 + dy, 0, height - 1) * width + clamp(x0 + dx, 0, width - 1)] !== 0;
      straight[(y0 + 1) * (width + 1) + x0 + 1] = near ? 1 : 0;
    }
  const { levelCells } = source;
  const relief = levelCells && { levelCells, slopes: slopes as number[], ladders: ladders as { x: number; y: number }[] };
  return {
    ...(relief && {
      cliffs: (tileX: number, tileY: number) => groundLevels(width, height, relief, tileX, tileY),
      cellLevel: (cx: number, cy: number) => Math.max(0, groundCellLevel(width, height, relief, cx, cy) + 1),
    }),
    straight,
    width: source.width,
    height: source.height,
    levels,
    slopes: source.slopes,
    sea: Uint8Array.from(source.levels, (level) => (level < 0 ? 1 : 0)),
    ladders: source.ladders,
    moisture: source.moisture,
    top: levels.reduce((top, level) => Math.max(top, level), 0),
  };
}

const levelAt = (maps: Maps, x: number, y: number) => maps.levels[y * maps.width + x];

/** `TerrainHeightField`: one texel's drawn height, plateau outlines smoothed and wobbled, ramps exact. */
function texelHeight(maps: Maps, x: number, y: number): number {
  const tileX = Math.trunc(x / TEXELS_PER_TILE);
  const tileY = Math.trunc(y / TEXELS_PER_TILE);
  const slope = maps.slopes[tileY * maps.width + tileX];
  if (slope !== 0) {
    const level = levelAt(maps, tileX, tileY);
    const localX = f(f((x % TEXELS_PER_TILE) + 0.5) / TEXELS_PER_TILE);
    const localY = f(f((y % TEXELS_PER_TILE) + 0.5) / TEXELS_PER_TILE);
    switch (slope) {
      case 1: return f(level + f(localY * 0.5));
      case 2: return f(f(level + 0.5) + f(localY * 0.5));
      case 3: return f(level + localX);
      case 4: return f(f(level + 1) - localX);
      default: throw new Error(`Unknown tile slope ${slope}.`);
    }
  }
  if (maps.cliffs) {
    // Cliffs run along their lines; only the coast is shaped from the tiles.
    const pixels = maps.cliffs(tileX, tileY);
    const level = pixels ? pixels[(y % TEXELS_PER_TILE) * TEXELS_PER_TILE + (x % TEXELS_PER_TILE)]
      : Math.max(0, levelAt(maps, tileX, tileY) - 1);
    return level > 0 ? level + 1 : Math.min(tileHeight(maps, x, y), 1);
  }
  return tileHeight(maps, x, y);
}

/** A texel's height as the tiles shape it, plateau outlines smoothed and wobbled. */
function tileHeight(maps: Maps, x: number, y: number): number {
  const tileX = Math.trunc(x / TEXELS_PER_TILE);
  const tileY = Math.trunc(y / TEXELS_PER_TILE);
  const u = f(f(f(x + 0.5) / TEXELS_PER_TILE) - 0.5);
  const v = f(f(f(y + 0.5) / TEXELS_PER_TILE) - 0.5);
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const fx = f(u - x0);
  const fy = f(v - y0);
  // Next to a ramp or a ladder the outline keeps to the tile edges.
  if (maps.straight[(y0 + 1) * (maps.width + 1) + x0 + 1]) return levelAt(maps, tileX, tileY);

  const right = Math.min(x0 + 1, maps.width - 1);
  const leftX = Math.max(x0, 0);
  const upper = Math.min(y0 + 1, maps.height - 1);
  const lowerY = Math.max(y0, 0);
  const southWest = levelAt(maps, leftX, lowerY);
  const southEast = levelAt(maps, right, lowerY);
  const northWest = levelAt(maps, leftX, upper);
  const northEast = levelAt(maps, right, upper);
  const wobble = f(f(f(wobbleNoise(x, y) - 0.5) * 2) * WOBBLE);
  let height = 0;
  for (let level = 1; level <= maps.top; level++) {
    const blend = lerp(lerp(southWest >= level ? 1 : 0, southEast >= level ? 1 : 0, fx),
      lerp(northWest >= level ? 1 : 0, northEast >= level ? 1 : 0, fx), fy);
    if (f(blend + wobble) <= 0.5) break;
    height = level;
  }
  return height;
}

const WOBBLE = f(0.16);
const WOBBLE_SPACING = 8;

function wobbleNoise(x: number, y: number): number {
  const u = f(x / WOBBLE_SPACING);
  const v = f(y / WOBBLE_SPACING);
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const fx = smooth(f(u - x0));
  const fy = smooth(f(v - y0));
  const at = (hx: number, hy: number) => hash(hx, hy, GROUND_SEED);
  return lerp(lerp(at(x0, y0), at(x0 + 1, y0), fx), lerp(at(x0, y0 + 1), at(x0 + 1, y0 + 1), fx), fy);
}

/** `GroundMaterialMap`: each cell's heavier material, its lighter one and that one's weight out of 255. */
interface Cells {
  width: number;
  height: number;
  main: Uint8Array;
  blend: Uint8Array;
  weight: Uint8Array;
}

function setCell(cells: Cells, x: number, y: number, material: number, blend = material, weight = 0) {
  if (weight > 127) [material, blend, weight] = [blend, material, 255 - weight];
  if (material === blend) weight = 0;
  const index = y * cells.width + x;
  cells.main[index] = material;
  cells.blend[index] = blend;
  cells.weight[index] = weight;
}

function mainAt(cells: Cells, tileX: number, tileY: number): number {
  const counts = new Array<number>(GROUND_MATERIALS.length).fill(0);
  for (let y = 0; y < CELLS_PER_TILE; y++)
    for (let x = 0; x < CELLS_PER_TILE; x++) {
      const index = (tileY * CELLS_PER_TILE + y) * cells.width + tileX * CELLS_PER_TILE + x;
      counts[cells.main[index]] += 255 - cells.weight[index];
      counts[cells.blend[index]] += cells.weight[index];
    }
  let main = 0;
  for (let i = 1; i < counts.length; i++) if (counts[i] >= counts[main]) main = i;
  return main;
}

/** The columns and rows of tiles from `left, bottom` up to, but not with, `right, top`. */
interface TileArea { left: number; bottom: number; right: number; top: number }

const growArea = ({ left, bottom, right, top }: TileArea, by: number, maps: Maps): TileArea => ({
  left: Math.max(left - by, 0), bottom: Math.max(bottom - by, 0),
  right: Math.min(right + by, maps.width), top: Math.min(top + by, maps.height),
});

/** `MapTerrain.SetGroundWeights` then `RoundSandEdges`, for the cells of an area; the cells elsewhere stay empty. */
function groundCells(maps: Maps, used: GroundSource['weights'], usedMaterials: readonly number[], area: TileArea): Cells {
  const width = maps.width * CELLS_PER_TILE;
  const height = maps.height * CELLS_PER_TILE;
  const cells: Cells = { width, height, main: new Uint8Array(width * height), blend: new Uint8Array(width * height),
    weight: new Uint8Array(width * height) };
  // Rounding a tile's sand looks at the tiles around it.
  const around = growArea(area, 1, maps);
  for (let cy = around.bottom * CELLS_PER_TILE; cy < around.top * CELLS_PER_TILE; cy++)
    for (let cx = around.left * CELLS_PER_TILE; cx < around.right * CELLS_PER_TILE; cx++) {
      if (levelAt(maps, Math.trunc(cx / CELLS_PER_TILE), Math.trunc(cy / CELLS_PER_TILE)) === 0) continue;
      // The weights' rows run from the north.
      const stored = (height - 1 - cy) * width + cx;
      let first = -1;
      let second = -1;
      for (let i = 0; i < used.length; i++) {
        if (used[i].weights[stored] === 0) continue;
        if (first < 0) first = i;
        else second = i;
      }
      if (first < 0) continue;
      if (second < 0) setCell(cells, cx, cy, usedMaterials[first]);
      else setCell(cells, cx, cy, usedMaterials[first], usedMaterials[second], used[second].weights[stored]);
    }
  roundSandEdges(cells, maps, area, around);
  return cells;
}

const SAND_WOBBLE = f(0.3);

function roundSandEdges(cells: Cells, maps: Maps, area: TileArea, around: TileArea) {
  const { width, height } = maps;
  const tiles = new Uint8Array(width * height);
  for (let y = around.bottom; y < around.top; y++)
    for (let x = around.left; x < around.right; x++) tiles[y * width + x] = mainAt(cells, x, y);
  const tileAt = (x: number, y: number) => tiles[clamp(y, 0, height - 1) * width + clamp(x, 0, width - 1)];
  const sandNoise = (x: number, y: number) => {
    const u = f(x / 3);
    const v = f(y / 3);
    const x0 = Math.floor(u);
    const y0 = Math.floor(v);
    const fx = smooth(f(u - x0));
    const fy = smooth(f(v - y0));
    return lerp(lerp(hash(x0, y0), hash(x0 + 1, y0), fx), lerp(hash(x0, y0 + 1), hash(x0 + 1, y0 + 1), fx), fy);
  };

  for (let cy = area.bottom * CELLS_PER_TILE; cy < area.top * CELLS_PER_TILE; cy++)
    for (let cx = area.left * CELLS_PER_TILE; cx < area.right * CELLS_PER_TILE; cx++) {
      const u = f(f(f(cx + 0.5) / CELLS_PER_TILE) - 0.5);
      const v = f(f(f(cy + 0.5) / CELLS_PER_TILE) - 0.5);
      const x0 = Math.floor(u);
      const y0 = Math.floor(v);
      const fx = f(u - x0);
      const fy = f(v - y0);
      const ownX = Math.trunc(cx / CELLS_PER_TILE);
      const ownY = Math.trunc(cy / CELLS_PER_TILE);
      const own = tiles[ownY * width + ownX];
      // A tile across a cliff counts as the cell's own; sea only blends with sea-level shore (level 1),
      // never painting sand onto raised cliffs (level >= 2).
      const corner = (x: number, y: number) => {
        const tx = clamp(x, 0, width - 1);
        const ty = clamp(y, 0, height - 1);
        const ownLevel = levelAt(maps, ownX, ownY);
        const otherLevel = levelAt(maps, tx, ty);
        const sameGround = otherLevel === ownLevel
          || (maps.sea[ty * width + tx] && ownLevel === 1)
          || (maps.sea[ownY * width + ownX] && otherLevel === 1);
        return sameGround ? tileAt(x, y) : own;
      };
      const corners = [corner(x0, y0), corner(x0 + 1, y0), corner(x0, y0 + 1), corner(x0 + 1, y0 + 1)];
      const sandCorners = corners.filter((material) => material === SAND).length;
      if (sandCorners === 0 || sandCorners === 4 || cells.weight[cy * cells.width + cx] > 0) continue;
      const sandAt = (i: number) => (corners[i] === SAND ? 1 : 0);
      let sand = lerp(lerp(sandAt(0), sandAt(1), fx), lerp(sandAt(2), sandAt(3), fx), fy);
      sand = f(sand + f(f(f(sandNoise(cx, cy) - 0.5) * 2) * SAND_WOBBLE));
      if (sand > 0.5) {
        setCell(cells, cx, cy, SAND);
        continue;
      }
      let nearest = -1;
      let best = Infinity;
      for (let i = 0; i < 4; i++) {
        if (corners[i] === SAND) continue;
        const dx = f((i % 2) - fx);
        const dy = f(Math.trunc(i / 2) - fy);
        const distance = f(f(dx * dx) + f(dy * dy));
        if (distance < best) [best, nearest] = [distance, i];
      }
      setCell(cells, cx, cy, corners[nearest]);
    }
}

/** `GroundPainter.DrawnLevel`: the level a texel is drawn at. Ramps keep their tile's level. */
function drawnLevel(maps: Maps, x: number, y: number, height: number): number {
  const tileX = Math.trunc(x / TEXELS_PER_TILE);
  const tileY = Math.trunc(y / TEXELS_PER_TILE);
  return maps.slopes[tileY * maps.width + tileX] !== 0 || height !== Math.floor(height) ? levelAt(maps, tileX, tileY) : height;
}

/** `GroundPainter.SourceTile`: the tile whose ground shows at a texel drawn at the level. */
function sourceTile(maps: Maps, x: number, y: number, level: number): number {
  const tileX = Math.trunc(x / TEXELS_PER_TILE);
  const tileY = Math.trunc(y / TEXELS_PER_TILE);
  if (levelAt(maps, tileX, tileY) === level) return tileY * maps.width + tileX;
  const centreX = f(x + 0.5);
  const centreY = f(y + 0.5);
  let best = -1;
  let bestLevel = Infinity;
  let bestDistance = Infinity;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const nx = tileX + dx;
      const ny = tileY + dy;
      if (nx < 0 || ny < 0 || nx >= maps.width || ny >= maps.height) continue;
      const neighbourLevel = levelAt(maps, nx, ny);
      if (neighbourLevel < level) continue;
      const gapX = Math.max(Math.max(f(nx * TEXELS_PER_TILE - centreX), f(centreX - (nx + 1) * TEXELS_PER_TILE)), 0);
      const gapY = Math.max(Math.max(f(ny * TEXELS_PER_TILE - centreY), f(centreY - (ny + 1) * TEXELS_PER_TILE)), 0);
      const distance = f(f(gapX * gapX) + f(gapY * gapY));
      if (neighbourLevel < bestLevel || (neighbourLevel === bestLevel && distance < bestDistance)) {
        best = ny * maps.width + nx;
        bestLevel = neighbourLevel;
        bestDistance = distance;
      }
    }
  if (best < 0) throw new Error(`Texel ${x},${y} is drawn at level ${level}, but no tile around it reaches that level.`);
  return best;
}

/** The cell at a texel drawn at the level, or the nearest one beside it of that level. */
function cellOfLevel(cells: Cells, cellLevel: (cx: number, cy: number) => number, x: number, y: number, level: number): number {
  const cx = Math.trunc(x / TEXELS_PER_CELL);
  const cy = Math.trunc(y / TEXELS_PER_CELL);
  let [best, away] = [cy * cells.width + cx, Infinity];
  if (cellLevel(cx, cy) === level) return best;
  for (let ny = Math.max(cy - 2, 0); ny <= Math.min(cy + 2, cells.height - 1); ny++)
    for (let nx = Math.max(cx - 2, 0); nx <= Math.min(cx + 2, cells.width - 1); nx++) {
      const distance = Math.hypot((nx + 0.5) * TEXELS_PER_CELL - x - 0.5, (ny + 0.5) * TEXELS_PER_CELL - y - 0.5);
      if (distance < away && cellLevel(nx, ny) === level) [best, away] = [ny * cells.width + nx, distance];
    }
  return best;
}

/**
 * `GroundPainter.MaterialAt`: the material at a texel, blends mixed by noise, ground kept to its level; `edgeX, edgeY`
 * moves where it looks, in cells.
 */
function materialAt(cells: Cells, maps: Maps, x: number, y: number, height: number, weights: Float32Array,
  edgeX = 0, edgeY = 0): number {
  const level = drawnLevel(maps, x, y, height);
  // On freely drawn cliffs a level may lie where no tile has it, so the cells are asked themselves.
  const own = maps.cellLevel && cellOfLevel(cells, maps.cellLevel, x, y, level);
  const source = own === undefined ? sourceTile(maps, x, y, level) : 0;
  const sourceX = source % maps.width;
  const sourceY = Math.trunc(source / maps.width);
  const u = f(f(f(f(x + 0.5) / TEXELS_PER_CELL) - 0.5) + edgeX);
  const v = f(f(f(f(y + 0.5) / TEXELS_PER_CELL) - 0.5) + edgeY);
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const fx = f(u - x0);
  const fy = f(v - y0);
  weights.fill(0);
  for (let corner = 0; corner < 4; corner++) {
    let cx = clamp(x0 + (corner % 2), 0, cells.width - 1);
    let cy = clamp(y0 + Math.trunc(corner / 2), 0, cells.height - 1);
    if (own !== undefined) {
      if (maps.cellLevel!(cx, cy) !== level) {
        cx = own % cells.width;
        cy = Math.trunc(own / cells.width);
      }
    } else if (levelAt(maps, Math.trunc(cx / CELLS_PER_TILE), Math.trunc(cy / CELLS_PER_TILE)) !== level) {
      cx = clamp(cx, sourceX * CELLS_PER_TILE, sourceX * CELLS_PER_TILE + CELLS_PER_TILE - 1);
      cy = clamp(cy, sourceY * CELLS_PER_TILE, sourceY * CELLS_PER_TILE + CELLS_PER_TILE - 1);
    }
    const share = f((corner % 2 === 1 ? fx : f(1 - fx)) * (Math.trunc(corner / 2) === 1 ? fy : f(1 - fy)));
    const index = cy * cells.width + cx;
    const blend = f(cells.weight[index] / 255);
    weights[cells.main[index]] = f(weights[cells.main[index]] + f(share * f(1 - blend)));
    weights[cells.blend[index]] = f(weights[cells.blend[index]] + f(share * blend));
  }
  let heaviest = 0;
  let next = -1;
  for (let i = 1; i < weights.length; i++) if (weights[i] > weights[heaviest]) heaviest = i;
  for (let i = 0; i < weights.length; i++)
    if (i !== heaviest && weights[i] > 0 && (next < 0 || weights[i] > weights[next])) next = i;
  if (next < 0) return heaviest;
  const mix = hash(x + 7919, y + 7919) < f(0.35) ? hash(x + 3571, y - 3571) : hash(x >> 1, y >> 1);
  return f(weights[next] / f(weights[heaviest] + weights[next])) > mix ? next : heaviest;
}

/**
 * For each tile the texels from `left, bottom` to `right, top` lie in, its material where it and the tiles around it
 * are level ground of that one material, so every texel has it; else -1.
 */
function plainTiles(cells: Cells, maps: Maps, left: number, bottom: number, right: number, top: number): Int16Array {
  const { width, height, levels, slopes } = maps;
  const pure = new Int16Array(width * height).fill(-1);
  const plain = new Int16Array(width * height).fill(-1);
  const area = { left: Math.floor(left / TEXELS_PER_TILE), bottom: Math.floor(bottom / TEXELS_PER_TILE),
    right: Math.ceil(right / TEXELS_PER_TILE), top: Math.ceil(top / TEXELS_PER_TILE) };
  const around = growArea(area, 1, maps);
  for (let y = around.bottom; y < around.top; y++)
    for (let x = around.left; x < around.right; x++) {
      const first = y * CELLS_PER_TILE * cells.width + x * CELLS_PER_TILE;
      let same = slopes[y * width + x] === 0;
      for (let cy = 0; cy < CELLS_PER_TILE && same; cy++)
        for (let cx = 0; cx < CELLS_PER_TILE && same; cx++) {
          const cell = first + cy * cells.width + cx;
          same = cells.weight[cell] === 0 && cells.main[cell] === cells.main[first];
        }
      if (same) pure[y * width + x] = cells.main[first];
    }
  for (let y = area.bottom; y < area.top; y++)
    for (let x = area.left; x < area.right; x++) {
      const tile = y * width + x;
      let same = pure[tile] >= 0;
      for (let ny = Math.max(y - 1, 0); ny <= Math.min(y + 1, height - 1) && same; ny++)
        for (let nx = Math.max(x - 1, 0); nx <= Math.min(x + 1, width - 1) && same; nx++)
          same = pure[ny * width + nx] === pure[tile] && levels[ny * width + nx] === levels[tile];
      if (same) plain[tile] = pure[tile];
    }
  return plain;
}

function isUsed(weights: ArrayLike<number>): boolean {
  for (let i = 0; i < weights.length; i++) if (weights[i] > 0) return true;
  return false;
}

/** Texels of wet mud along a pond's waterline, at its narrowest and as much again where it widens. */
const WATERLINE_WIDTH = f(1.5);
const WATERLINE_SWELL = 2;
/** Texels of damp grass beyond the mud, at its narrowest and as much again where it widens. */
const DAMP_WIDTH = 5;
const DAMP_SWELL = 4;
/** Texels along the shore between the bank's turns in width. */
const BANK_WIDTH_SPACING = 20;
const BANK_REACH = f(1.5 + 2 + 5 + 4 + 1);
const FAR = f(3.4028234663852886e38);
const DAMP = f(0.38);
const DAMP_LIGHT = f(0.2);

const NO_PATCH = 255;

/** `GroundPainter.RoadMarks` over a span of the world: where each texel lies on the road painted over it, and its patch. */
class Marks {
  /** Distance from the road's middle as a share of its half width; FAR off roads. */
  readonly across: Float32Array;
  readonly along: Float32Array;
  readonly fromEdge: Float32Array;
  readonly wide: Uint8Array;
  /** The material of a trail's or bank's patch over the texel, or NO_PATCH. */
  readonly patch: Uint8Array;
  readonly bare: Uint8Array;
  readonly shade: Float32Array;
  readonly damp: Float32Array;

  constructor(count: number) {
    this.across = new Float32Array(count).fill(FAR);
    this.along = new Float32Array(count);
    this.fromEdge = new Float32Array(count);
    this.wide = new Uint8Array(count);
    this.patch = new Uint8Array(count).fill(NO_PATCH);
    this.bare = new Uint8Array(count);
    this.shade = new Float32Array(count);
    this.damp = new Float32Array(count);
  }
}

/** How much a road's width swells and narrows along it, as a share of its half width. */
const ROAD_WIDTH_VARIATION = f(0.12);
/** Texels along a road between its width's turns. */
const ROAD_WIDTH_SPACING = 40;
/** Texels along a road per possible grass tuft on each edge, and how far a tuft reaches in. */
const TUFT_SPACING = 3;
const TUFT_REACH = f(1.5);
/** Texels either side of a road's edge over which it blends into the ground. */
const EDGE_BLEND = f(1.25);
/** Texels over which a road fades into the ground where it meets a gap. */
const FADE_LENGTH = 24;
/** Texels between the middles of a patchy trail's patches. */
const PATCH_SPACING = 5;
const PATCH_CHANCE = f(0.9);
const BARE_REACH = f(0.6);
const BARE_CHANCE = f(0.75);
const PATCH_SHADE = f(0.05);
const TUFT_CHANCE = f(0.3);

/** The texels a painter works over: `width` by `height` from (`left`, `bottom`). */
interface Span {
  left: number;
  bottom: number;
  width: number;
  height: number;
}

/** `Color32.Lerp` into `out`; Unity casts the sums to bytes unrounded. */
function lerpColour(out: Uint8Array, at: number, a: ArrayLike<number>, b: ArrayLike<number>, t: number) {
  t = clamp(t, 0, 1);
  for (let channel = 0; channel < 4; channel++) out[at + channel] = Math.trunc(a[channel] + (b[channel] - a[channel]) * t);
}

/** `GroundPainter.Scale`. */
function scaleColour(pixels: Uint8Array, at: number, factor: number) {
  for (let channel = 0; channel < 3; channel++) pixels[at + channel] = Math.trunc(Math.min(255, f(pixels[at + channel] * factor)));
}

const FLATTENED = [176, 164, 140, 255];

/** `GroundPainter.WearRoad`: a faint darker rim, and on wide roads a lighter worn middle and ruts. */
function wearRoad(pixels: Uint8Array, at: number, marks: Marks, index: number, x: number, y: number) {
  const across = marks.across[index];
  if (marks.fromEdge[index] < 1) scaleColour(pixels, at, f(0.9));
  else if (!marks.wide[index]) return;
  else if (across > f(0.48) && across < f(0.64) && smoothNoise(f(marks.along[index] / 12), 31) > f(0.35)) scaleColour(pixels, at, f(0.93));
  else if (across < f(0.3) && hash(x, y) < f(0.75)) scaleColour(pixels, at, f(1.05));
}

/** `GroundPainter.Smooth`: smooth value noise in [0, 1] along one axis. */
function smoothNoise(t: number, salt: number): number {
  const i = Math.floor(t);
  const fraction = f(t - i);
  return lerp(hash(i, salt), hash(i + 1, salt), f(f(fraction * fraction) * f(3 - f(2 * fraction))));
}

const distance2 = (ax: number, ay: number, bx: number, by: number) => {
  const dx = f(ax - bx);
  const dy = f(ay - by);
  return f(Math.sqrt(f(f(dx * dx) + f(dy * dy))));
};

/**
 * `GroundPainter.PaintRoad` over the span: the road's material within its edge, on texels drawn at the level of the
 * nearest point on its curve, its edge swelling, tufted and blended, faded towards gaps; a patchy trail's patches.
 */
function paintRoad(road: GroundRoad, material: number, materials: Uint8Array, marks: Marks, span: Span, worldWidth: number,
  worldHeight: number, levelAt: (x: number, y: number) => number) {
  const half = f(f(road.width * TEXELS_PER_TILE) / 2);
  const reach = f(f(f(f(half * f(1.12)) + EDGE_BLEND) + PATCH_SPACING) + 1);
  const points = road.points.map(([x, y]) => [f(x * TEXELS_PER_TILE), f(y * TEXELS_PER_TILE)]);
  let total = 0;
  for (let i = 1; i < road.points.length; i++)
    total = f(total + f(distance2(road.points[i - 1][0], road.points[i - 1][1], road.points[i][0], road.points[i][1]) * TEXELS_PER_TILE));
  let start = 0;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    const x0 = Math.max(span.left, 0, Math.floor(f(Math.min(ax, bx) - reach)));
    const x1 = Math.min(span.left + span.width - 1, worldWidth - 1, Math.ceil(f(Math.max(ax, bx) + reach)));
    const y0 = Math.max(span.bottom, 0, Math.floor(f(Math.min(ay, by) - reach)));
    const y1 = Math.min(span.bottom + span.height - 1, worldHeight - 1, Math.ceil(f(Math.max(ay, by) + reach)));
    const sx = f(bx - ax);
    const sy = f(by - ay);
    const length = f(Math.sqrt(f(f(sx * sx) + f(sy * sy))));
    const lengthSquared = Math.max(f(f(sx * sx) + f(sy * sy)), f(1e-6));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const cx = f(x + 0.5);
        const cy = f(y + 0.5);
        const t = clamp(f(f(f(f(cx - ax) * sx) + f(f(cy - ay) * sy)) / lengthSquared), 0, 1);
        const nearestX = f(ax + f(sx * t));
        const nearestY = f(ay + f(sy * t));
        const along = f(start + f(t * length));
        const distance = distance2(cx, cy, nearestX, nearestY);
        const side = f(f(sx * f(cy - ay)) - f(sy * f(cx - ax))) >= 0 ? 1 : 2;
        let edge = f(half * f(1 + f(ROAD_WIDTH_VARIATION * f(f(smoothNoise(f(along / ROAD_WIDTH_SPACING), 17) * 2) - 1))));
        if (hash(Math.floor(f(along / TUFT_SPACING)), side * 7919) < TUFT_CHANCE) edge = f(edge - TUFT_REACH);
        if (road.patchy) {
          paintPatch(x, y, ax, ay, sx, sy, lengthSquared, edge, material, marks, span, worldWidth, worldHeight, levelAt);
          continue;
        }
        const blend = f(f(f(f(hash(x, y) * f(0.6)) + f(hash(x >> 1, y >> 1) * f(0.4))) * 2) - 1);
        let fade = Math.min(road.fadesIn ? f(along / FADE_LENGTH) : 1, road.fadesOut ? f(f(total - along) / FADE_LENGTH) : 1);
        fade = clamp(fade, 0, 1);
        fade = f(f(f(f(-2 * fade) * fade) * fade) + f(f(3 * fade) * fade));
        if (distance > f(f(edge * f(f(0.4) + f(f(0.6) * fade))) + f(EDGE_BLEND * blend))) continue;
        if (hash(x + 3571, y + 7907) > f(fade + f(0.1))) continue;
        const nx = clamp(Math.trunc(nearestX), 0, worldWidth - 1);
        const ny = clamp(Math.trunc(nearestY), 0, worldHeight - 1);
        if (levelAt(x, y) !== levelAt(nx, ny)) continue;
        const index = (y - span.bottom) * span.width + x - span.left;
        const across = f(distance / half);
        // Where roads or a road's segments overlap, the texel belongs to the one whose middle is nearest.
        if (across >= marks.across[index]) continue;
        materials[index] = material;
        marks.across[index] = across;
        marks.along[index] = along;
        marks.fromEdge[index] = f(edge - distance);
        marks.wide[index] = road.width >= 1.5 ? 1 : 0;
      }
    start = f(start + length);
  }
}

/** `GroundPainter.PaintPatch`: a patchy trail's texel, by the jittered Voronoi cell it lies in. */
function paintPatch(x: number, y: number, ax: number, ay: number, sx: number, sy: number, lengthSquared: number, edge: number,
  material: number, marks: Marks, span: Span, worldWidth: number, worldHeight: number, levelAt: (x: number, y: number) => number) {
  const gx = Math.trunc(x / PATCH_SPACING);
  const gy = Math.trunc(y / PATCH_SPACING);
  let middleX = 0;
  let middleY = 0;
  let cellX = 0;
  let cellY = 0;
  let best = FAR;
  const cx = f(x + 0.5);
  const cy = f(y + 0.5);
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const nx = gx + dx;
      const ny = gy + dy;
      const px = f(f(nx + hash(nx, ny * 31 + 7)) * PATCH_SPACING);
      const py = f(f(ny + hash(nx * 17 + 3, ny)) * PATCH_SPACING);
      const ex = f(px - cx);
      const ey = f(py - cy);
      const distance = f(f(ex * ex) + f(ey * ey));
      if (distance >= best) continue;
      best = distance;
      [middleX, middleY, cellX, cellY] = [px, py, nx, ny];
    }
  const t = clamp(f(f(f(f(middleX - ax) * sx) + f(f(middleY - ay) * sy)) / lengthSquared), 0, 1);
  const onCurveX = f(ax + f(sx * t));
  const onCurveY = f(ay + f(sy * t));
  const fromMiddle = f(distance2(middleX, middleY, onCurveX, onCurveY) / edge);
  if (fromMiddle > 1 || hash(cellX + 9173, cellY + 4241) > f(PATCH_CHANCE * f(1 - f(fromMiddle * fromMiddle)))) return;
  const nx = clamp(Math.trunc(onCurveX), 0, worldWidth - 1);
  const ny = clamp(Math.trunc(onCurveY), 0, worldHeight - 1);
  if (levelAt(x, y) !== levelAt(nx, ny)) return;
  const index = (y - span.bottom) * span.width + x - span.left;
  marks.patch[index] = material;
  marks.bare[index] = fromMiddle < BARE_REACH && hash(cellX + 613, cellY + 2297) < BARE_CHANCE ? 1 : 0;
  marks.shade[index] = f(1 + f(f(f(hash(cellX + 71, cellY + 997) * 2) - 1) * PATCH_SHADE));
}

/**
 * `GroundPainter.PaintBanks` over the span: a thin ring of wet mud at the waterline, then damp ground in two steps.
 */
function paintBanks(beds: Uint8Array, marks: Marks, { left, bottom, width, height }: Span) {
  const distance = new Float32Array(width * height);
  for (let i = 0; i < distance.length; i++) distance[i] = beds[i] ? 0 : FAR;
  const relax = (x: number, y: number, dx: number, dy: number, cost: number) => {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) return;
    const index = y * width + x;
    distance[index] = Math.min(distance[index], f(distance[ny * width + nx] + cost));
  };
  const diagonal = f(1.4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      relax(x, y, -1, 0, 1); relax(x, y, 0, -1, 1); relax(x, y, -1, -1, diagonal); relax(x, y, 1, -1, diagonal);
    }
  for (let y = height - 1; y >= 0; y--)
    for (let x = width - 1; x >= 0; x--) {
      relax(x, y, 1, 0, 1); relax(x, y, 0, 1, 1); relax(x, y, 1, 1, diagonal); relax(x, y, -1, 1, diagonal);
    }

  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const d = distance[index];
      if (d === 0 || d > BANK_REACH) continue;
      const worldX = left + x;
      const worldY = bottom + y;
      const mudWidth = f(WATERLINE_WIDTH + f(WATERLINE_SWELL * noise(worldX, worldY, BANK_WIDTH_SPACING, 4021)));
      const dampWidth = f(f(mudWidth + DAMP_WIDTH) + f(DAMP_SWELL * noise(worldX, worldY, f(BANK_WIDTH_SPACING * 1.5), 977)));
      const grain = f(f(hash(worldX >> 1, worldY >> 1) - 0.5) * 1.5);
      if (d <= f(mudWidth + f(grain * 0.5))) {
        marks.patch[index] = MUD;
        marks.bare[index] = 1;
        marks.shade[index] = f(0.82);
      } else if (d <= f(dampWidth + grain))
        marks.damp[index] = f(d - mudWidth) < f(f(f(dampWidth - mudWidth) * f(0.45)) + grain) ? DAMP : DAMP_LIGHT;
    }
}

/** A map's coast: the whole ground's heights with the seabed's shelf raised, and each texel's distance inland. */
export interface GroundShore {
  heights: Float32Array;
  inland: Float32Array;
}

/**
 * The map's coast as Unity measures it (`TerrainMap`), or null without sea. It follows only the relief, its rock and the
 * beach slope, so a painter for the same relief can take it again.
 */
export function groundShore(source: GroundSource, palette: GroundPalette): GroundShore | null {
  const maps = liftMaps(source);
  if (!maps.sea.some((sea) => sea)) return null;
  const texelsWide = maps.width * TEXELS_PER_TILE;
  const texelsHigh = maps.height * TEXELS_PER_TILE;
  const heights = new Float32Array(texelsWide * texelsHigh);
  for (let y = 0; y < texelsHigh; y++)
    for (let x = 0; x < texelsWide; x++) heights[y * texelsWide + x] = texelHeight(maps, x, y);
  const reach = f(palette.beachSlope);
  if (reach > 0) {
    const offshore = shoreDistances(heights, texelsWide, texelsHigh, SEA_SHORE_RANGE, false);
    for (let i = 0; i < heights.length; i++)
      if (heights[i] < 1 && offshore[i] < reach) heights[i] = Math.max(heights[i], f(1 - f(offshore[i] / reach)));
  }
  return { heights, inland: shoreDistances(heights, texelsWide, texelsHigh, INLAND_RANGE, true, source.rock) };
}

/**
 * Brings a coast's heights up to date in blocks of tiles ([x, y, width, height]) whose levels changed. False where the
 * change moves the coast itself, which then has to be measured again.
 */
export function reshapeShore(shore: GroundShore, source: GroundSource,
  blocks: readonly (readonly [number, number, number, number])[]): boolean {
  const maps = liftMaps(source);
  const texelsWide = maps.width * TEXELS_PER_TILE;
  for (const [tileX, tileY, wide, high] of blocks)
    for (let y = tileY * TEXELS_PER_TILE; y < (tileY + high) * TEXELS_PER_TILE; y++)
      for (let x = tileX * TEXELS_PER_TILE; x < (tileX + wide) * TEXELS_PER_TILE; x++) {
        const height = texelHeight(maps, x, y);
        const at = y * texelsWide + x;
        // Below 1 the coast holds the beach's rise, which stays while the coast does.
        if (height < 1 !== shore.heights[at] < 1) return false;
        if (height >= 1) shore.heights[at] = height;
      }
  return true;
}

/** A painter for one map and palette, painting the whole ground or a block of tiles of it. */
export interface GroundPainter {
  /** Paints the tiles from (x, y) up and right, `width` by `height` tiles, into `pixels` (RGBA, rows from the south). */
  paint(pixels: Uint8Array, x?: number, y?: number, width?: number, height?: number): void;
}

/**
 * Prepares the map's ground for painting: its levels as Unity lifts them, each cell's materials and the palette by
 * material. Throws where the palette misses a material or the map uses a terrain no surface lists.
 */
export function groundPainter(source: GroundSource, palette: GroundPalette,
  shore: GroundShore | null = groundShore(source, palette)): GroundPainter {
  const maps = liftMaps(source);
  const byMaterial = GROUND_MATERIALS.map((name, index) => {
    const matching = palette.surfaces.filter((surface) => surface.material === name);
    if (matching.length === 0 && index > 8) return null;
    if (matching.length !== 1) throw new Error(`The terrain palette needs one surface of material ${name}, not ${matching.length}.`);
    const surface = matching[0];
    return { ...surface, variations: surface.variations.map((variation) => ({ ...variation, rule: parseRule(variation.rule),
      patchSize: f(variation.patchSize), coverage: f(variation.coverage) })) };
  });
  const terrainMaterials = new Map<string, number>();
  byMaterial.forEach((surface, material) => surface?.mapTerrainIds.forEach((id) => terrainMaterials.set(id, material)));
  const used = source.weights.filter(({ weights }) => isUsed(weights));
  const usedMaterials = used.map(({ terrainId }) => {
    const material = terrainMaterials.get(terrainId);
    if (material === undefined) throw new Error(`No terrain surface lists map terrain '${terrainId}'.`);
    return material;
  });
  const priority = byMaterial.map((surface) => surface?.edgePriority ?? -1);
  const texelsWide = maps.width * TEXELS_PER_TILE;
  const texelsHigh = maps.height * TEXELS_PER_TILE;
  const { heights: worldHeights, inland } = shore ?? { heights: null, inland: null };
  const scatters = byMaterial.flatMap((surface, material) => (surface?.scatter ?? []).map((scatter, i) => {
    const size = scatter.art.height;
    const totalWeight = (scatter.rarity ?? []).reduce((sum, entry) => sum + entry.weight, 0);
    return { ...scatter, material, size, count: Math.trunc(scatter.art.width / size), totalWeight,
      salt: (GROUND_SEED + material * 211 + i * 31) | 0, clumpSize: f(scatter.clumpSize), clumpAmount: f(scatter.clumpAmount) };
  }))
    // Beach details need each texel's distance inland; without sea Unity skips them.
    .filter((scatter) => !scatter.beachOnly || inland);
  const rim = [1, 3, 5].map((at) => parseInt(palette.rimTint.slice(at, at + 2), 16));
  const weights = new Float32Array(GROUND_MATERIALS.length);
  const tries = scatters.map((scatter) => roundToInt(f(f(f(f(scatter.perTile) * texelsWide) * texelsHigh) / 256)));

  // Pond beds, per texel from the south.
  let beds: Uint8Array | null = null;
  for (const mask of source.ponds ?? []) {
    if (mask.length !== texelsWide * texelsHigh)
      throw new Error(`A water mask has ${mask.length} pixels, not the map's ${texelsWide}x${texelsHigh}.`);
    beds ??= new Uint8Array(texelsWide * texelsHigh);
    for (let row = 0; row < texelsHigh; row++)
      for (let x = 0; x < texelsWide; x++) if (mask[row * texelsWide + x]) beds[(texelsHigh - 1 - row) * texelsWide + x] = 1;
  }
  // Texels around a block whose materials it needs: the rim's neighbour, a bank's reach to its water and a stamp's
  // area with its clearance.
  const margin = Math.max(1, beds ? Math.ceil(BANK_REACH) : 0,
    ...scatters.map((scatter) => scatter.size + scatter.edgeClearance));
  const roads = (source.roads ?? []).map((road) => {
    const material = terrainMaterials.get(road.terrainId);
    if (material === undefined) throw new Error(`No terrain surface lists road terrain '${road.terrainId}'.`);
    return { road, material };
  });
  const scratch = new Uint8Array(8);

  return {
    paint(pixels, tileX = 0, tileY = 0, tilesWide = maps.width, tilesHigh = maps.height) {
      const x0 = tileX * TEXELS_PER_TILE;
      const y0 = tileY * TEXELS_PER_TILE;
      const x1 = (tileX + tilesWide) * TEXELS_PER_TILE;
      const y1 = (tileY + tilesHigh) * TEXELS_PER_TILE;
      // Materials over the block and the margin around it, pond beds turned to mud.
      const left = Math.max(x0 - margin, 0);
      const bottom = Math.max(y0 - margin, 0);
      const right = Math.min(x1 + margin, texelsWide);
      const top = Math.min(y1 + margin, texelsHigh);
      const spanX = right - left;
      const spanY = top - bottom;
      // A texel's material comes from its own cell or, by an outline, from one of a tile beside it.
      const cells = groundCells(maps, used, usedMaterials, growArea({
        left: Math.floor(left / TEXELS_PER_TILE), bottom: Math.floor(bottom / TEXELS_PER_TILE),
        right: Math.ceil(right / TEXELS_PER_TILE), top: Math.ceil(top / TEXELS_PER_TILE),
      }, 1, maps));
      const plain = plainTiles(cells, maps, left, bottom, right, top);
      const heights = new Float32Array(spanX * spanY);
      const materials = new Uint8Array(spanX * spanY);
      const spanBeds = beds ? new Uint8Array(spanX * spanY) : null;
      const organicEdge = (palette.macroContrast ?? 0) > 0;
      const spanArea = { left, bottom, width: spanX, height: spanY };
      const edgesX = organicEdge ? noiseField(spanArea, 14, (GROUND_SEED + 1511) | 0) : null;
      const edgesY = organicEdge ? noiseField(spanArea, 14, (GROUND_SEED + 1723) | 0) : null;
      for (let y = bottom; y < top; y++)
        for (let x = left; x < right; x++) {
          const at = (y - bottom) * spanX + x - left;
          heights[at] = worldHeights ? worldHeights[y * texelsWide + x] : texelHeight(maps, x, y);
          const only = plain[Math.trunc(y / TEXELS_PER_TILE) * maps.width + Math.trunc(x / TEXELS_PER_TILE)];
          materials[at] = only >= 0 ? only : materialAt(cells, maps, x, y, heights[at], weights,
            edgesX ? f(f(edgesX[at] - f(0.5)) * f(1.7)) : 0, edgesY ? f(f(edgesY[at] - f(0.5)) * f(1.7)) : 0);
          if (spanBeds && beds![y * texelsWide + x]) spanBeds[at] = 1;
        }
      const materialOf = (x: number, y: number) =>
        materials[(clamp(y, 0, texelsHigh - 1) - bottom) * spanX + clamp(x, 0, texelsWide - 1) - left];
      // Roads over the ground, then pond beds over the roads, then the banks.
      const span: Span = { left, bottom, width: spanX, height: spanY };
      const marks = roads.length || spanBeds ? new Marks(spanX * spanY) : null;
      const levelAt = (x: number, y: number) => {
        const inside = x >= left && x < right && y >= bottom && y < top;
        const height = inside ? heights[(y - bottom) * spanX + x - left]
          : worldHeights ? worldHeights[y * texelsWide + x] : texelHeight(maps, x, y);
        return drawnLevel(maps, x, y, height);
      };
      for (const { road, material } of roads) paintRoad(road, material, materials, marks!, span, texelsWide, texelsHigh, levelAt);
      if (spanBeds) {
        for (let at = 0; at < spanBeds.length; at++) {
          if (!spanBeds[at]) continue;
          materials[at] = MUD;
          marks!.across[at] = FAR;
          marks!.patch[at] = NO_PATCH;
        }
        paintBanks(spanBeds, marks!, span);
      }

      // The noise over the block; a variation's once a texel needs it.
      const blockArea = { left: x0, bottom: y0, width: x1 - x0, height: y1 - y0 };
      const macroBroad = organicEdge ? noiseField(blockArea, 10 * TEXELS_PER_TILE, (GROUND_SEED + 701) | 0) : null;
      const macroFine = organicEdge ? noiseField(blockArea, 4 * TEXELS_PER_TILE, (GROUND_SEED + 919) | 0) : null;
      const moistureNoise = organicEdge && source.moisture?.length ? noiseField(blockArea, 14, (GROUND_SEED + 1301) | 0) : null;
      const variationNoise = byMaterial.map((surface) =>
        surface?.variations.map((): { patches: Float32Array; grain: Float32Array } | null => null));
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) {
          const own = materialOf(x, y);
          const inBlock = (y - y0) * blockArea.width + x - x0;
          const surface = byMaterial[own]!;
          let art = surface.art;
          let tileWeights = surface.tileWeights;
          for (let v = 0; v < surface.variations.length; v++) {
            const variation = surface.variations[v];
            if (variation.rule) {
              let moistureValue = NaN;
              if (variation.rule.input === 'moisture' && source.moisture?.length) {
                if ((palette.macroContrast ?? 0) > 0) {
                  const mx = clamp(f(f(f(x + 0.5) / TEXELS_PER_TILE) - 0.5), 0, maps.width - 1);
                  const my = clamp(f(f(f(y + 0.5) / TEXELS_PER_TILE) - 0.5), 0, maps.height - 1);
                  const x0 = Math.floor(mx);
                  const y0 = Math.floor(my);
                  const x1 = Math.min(x0 + 1, maps.width - 1);
                  const y1 = Math.min(y0 + 1, maps.height - 1);
                  const tx = f(mx - x0);
                  const ty = f(my - y0);
                  const m00 = f(source.moisture[y0 * maps.width + x0]);
                  const m10 = f(source.moisture[y0 * maps.width + x1]);
                  const m01 = f(source.moisture[y1 * maps.width + x0]);
                  const m11 = f(source.moisture[y1 * maps.width + x1]);
                  moistureValue = lerp(lerp(m00, m10, tx), lerp(m01, m11, tx), ty);
                  moistureValue = f(moistureValue + f(f(moistureNoise![inBlock] - f(0.5)) * f(0.1)));
                } else {
                  moistureValue = f(source.moisture[Math.trunc(y / TEXELS_PER_TILE) * maps.width + Math.trunc(x / TEXELS_PER_TILE)]);
                }
              }
              const value = variation.rule.input === 'height'
                ? heights[(y - bottom) * spanX + x - left]
                : variation.rule.input === 'shore'
                  ? inland ? f(inland[y * texelsWide + x] / TEXELS_PER_TILE) : NaN
                  : moistureValue;
              if (!(variation.rule.lessThan ? value < variation.rule.threshold : value > variation.rule.threshold)) continue;
            }
            if (variation.coverage < 1) {
              let sample: number;
              if ((palette.macroContrast ?? 0) > 0) {
                // Smooth pixel-resolution patch edges without chunky 2×2 blocks or harsh speckle bleed.
                const { patches, grain } = variationNoise[own]![v] ??= {
                  patches: noiseField(blockArea, f(variation.patchSize * TEXELS_PER_TILE), (GROUND_SEED + own * 101 + v * 31) | 0),
                  grain: noiseField(blockArea, 6, (GROUND_SEED + own * 197 + v * 53) | 0),
                };
                sample = patches[inBlock];
                sample = f(sample + f(f(grain[inBlock] - f(0.5)) * f(0.18)));
                sample = f(sample + f(f(hash(x + own * 13 + v * 29, y + v * 17) - f(0.5)) * f(0.06)));
              } else {
                sample = noise(x >> 1, y >> 1, f(f(variation.patchSize * TEXELS_PER_TILE) / 2),
                  (GROUND_SEED + own * 101 + v * 31) | 0);
              }
              if (sample <= threshold(variation.coverage)) continue;
            }
            if (variation.coverage === 0) continue;
            art = variation.art;
            tileWeights = variation.tileWeights;
            break;
          }
          const tile = weightedVariant(Math.trunc(x / TEXELS_PER_TILE), Math.trunc(y / TEXELS_PER_TILE), own,
            Math.trunc(art.width / TEXELS_PER_TILE), tileWeights);
          const from = ((y % TEXELS_PER_TILE) * art.width + tile * TEXELS_PER_TILE + (x % TEXELS_PER_TILE)) * 4;
          const to = (y * texelsWide + x) * 4;
          const ownPriority = priority[own];
          const rimmed = priority[materialOf(x + 1, y)] < ownPriority || priority[materialOf(x - 1, y)] < ownPriority
            || priority[materialOf(x, y + 1)] < ownPriority || priority[materialOf(x, y - 1)] < ownPriority;
          for (let channel = 0; channel < 3; channel++)
            pixels[to + channel] = rimmed ? Math.trunc((art.rgba[from + channel] * rim[channel]) / 255) : art.rgba[from + channel];
          pixels[to + 3] = rimmed ? 255 : art.rgba[from + 3];
          if (marks) {
            const at = (y - bottom) * spanX + x - left;
            if (marks.across[at] <= 1) wearRoad(pixels, to, marks, at, x, y);
            const trodden = marks.patch[at];
            if (trodden !== NO_PATCH) {
              // Bare patches show the surface outright; trodden ones are the ground flattened towards it. Each has its shade.
              const troddenArt = byMaterial[trodden]!.art;
              const troddenTile = weightedVariant(Math.trunc(x / TEXELS_PER_TILE), Math.trunc(y / TEXELS_PER_TILE), trodden,
                Math.trunc(troddenArt.width / TEXELS_PER_TILE), byMaterial[trodden]!.tileWeights);
              const surfaceAt = ((y % TEXELS_PER_TILE) * troddenArt.width + troddenTile * TEXELS_PER_TILE + (x % TEXELS_PER_TILE)) * 4;
              const surfaceColour = troddenArt.rgba.subarray(surfaceAt, surfaceAt + 4);
              if (marks.bare[at]) pixels.set(surfaceColour, to);
              else {
                lerpColour(scratch, 0, pixels.subarray(to, to + 4), FLATTENED, f(0.15));
                lerpColour(pixels, to, scratch, surfaceColour, f(0.35));
              }
              scaleColour(pixels, to, marks.shade[at]);
            }
            if (marks.damp[at] > 0) {
              // Damp ground: darker and a little greener.
              const colour = pixels.subarray(to, to + 4);
              scratch.set([Math.trunc(colour[0] * f(0.68)), Math.trunc(colour[1] * f(0.8)), Math.trunc(colour[2] * f(0.74)), colour[3]], 4);
              lerpColour(pixels, to, colour, scratch.subarray(4, 8), f(marks.damp[at] / DAMP));
            }
          }
          const macroContrast = palette.macroContrast ?? 0;
          if (macroContrast > 0) {
            const macro = f(f(f(0.65) * macroBroad![inBlock]) + f(f(0.35) * macroFine![inBlock]));
            const delta = f(f(f(macro - f(0.5)) * 2) * f(macroContrast));
            const warm = f(1 + delta);
            const cool = f(1 + f(delta * f(0.7)));
            pixels[to] = clamp(roundToInt(f(pixels[to] * warm)), 0, 255);
            pixels[to + 1] = clamp(roundToInt(f(pixels[to + 1] * warm)), 0, 255);
            pixels[to + 2] = clamp(roundToInt(f(pixels[to + 2] * cool)), 0, 255);
          }
          const cliffGrounding = palette.cliffGrounding ?? 0;
          if (cliffGrounding > 0) {
            const ownHeight = heights[(y - bottom) * spanX + x - left];
            if (ownHeight >= SEA_LEVEL) {
              let nearest = 99;
              const higher = (nx: number, ny: number) =>
                nx >= left && nx < left + spanX && ny >= bottom && ny < bottom + spanY
                && heights[(ny - bottom) * spanX + nx - left] > f(ownHeight + f(0.15));
              for (let d = 1; d <= 5; d++) {
                if (higher(x, y + d)
                  || (d <= 3 && (higher(x - d, y) || higher(x + d, y)))
                  || (d <= 2 && higher(x, y - d))) {
                  nearest = d;
                  break;
                }
              }
              if (nearest <= 5) {
                const k = f(f(1 - f((nearest - 1) / 5)) * f(cliffGrounding));
                let ao = f(1 - f(f(0.28) * f(k * k)));
                if (nearest <= 4 && hash(x + 17, y + 31) > f(0.74)) ao = f(ao * f(0.84));
                pixels[to] = clamp(roundToInt(f(pixels[to] * ao)), 0, 255);
                pixels[to + 1] = clamp(roundToInt(f(pixels[to + 1] * ao)), 0, 255);
                pixels[to + 2] = clamp(roundToInt(f(pixels[to + 2] * ao)), 0, 255);
              }
            }
          }
        }

      // Details, drawn in the order Unity draws them from one random sequence; only those over the block are stamped.
      const shared = new SeededRandom(GROUND_SEED);
      scatters.forEach((scatter, s) => {
        const { size, edgeClearance: clearance, art } = scatter;
        const random = scatter.beachOnly ? new SeededRandom(scatter.salt) : shared;
        for (let t = 0; t < tries[s]; t++) {
          const x = random.next(texelsWide);
          const y = random.next(texelsHigh);
          let roll = random.next(scatter.totalWeight > 0 ? scatter.totalWeight : scatter.count);
          if (scatter.beachOnly) {
            const centre = Math.min(y + Math.trunc(size / 2), texelsHigh - 1) * texelsWide + x;
            const level = worldHeights![centre];
            if (inland![centre] > 2 * TEXELS_PER_TILE || level > 1 || level < f(SEA_LEVEL - 0.5)) continue;
          }
          const stampLeft = x - Math.trunc(size / 2);
          if (stampLeft >= x1 || stampLeft + size <= x0 || y >= y1 || y + size <= y0) continue;
          if (scatter.clumpSize > 0) {
            let clumpCut = scatter.clumpAmount;
            if (!scatter.beachOnly && (palette.cliffGrounding ?? 0) > 0) {
              const cx = clamp(x, left, left + spanX - 1);
              const cy = clamp(y + Math.trunc(size / 2), bottom, bottom + spanY - 1);
              const ownAt = (cy - bottom) * spanX + cx - left;
              const ownH = heights[ownAt];
              let nearEdge = !!(marks && marks.damp[ownAt] > 0);
              if (!nearEdge && ownH >= SEA_LEVEL) {
                for (let step = 4; step <= 16 && !nearEdge; step += 4) {
                  for (const [dx, dy] of [[0, step], [step, 0], [-step, 0], [0, -Math.min(step, 8)]]) {
                    const nx = cx + dx;
                    const ny = cy + dy;
                    if (nx < 0 || nx >= texelsWide || ny < 0 || ny >= texelsHigh) continue;
                    // From the whole map, not the block's span: a stamp on a block's edge is judged alike from both sides.
                    const there = worldHeights ? worldHeights[ny * texelsWide + nx] : texelHeight(maps, nx, ny);
                    if (there > f(ownH + f(0.15))) { nearEdge = true; break; }
                  }
                }
              }
              clumpCut = nearEdge ? Math.max(0.05, clumpCut - 0.25) : Math.min(0.95, clumpCut + 0.14);
            }
            if (noise(x, y, f(scatter.clumpSize * TEXELS_PER_TILE), scatter.salt) <= threshold(clumpCut)) continue;
          }
          if (!covered(scatter.material, stampLeft - clearance, y - clearance, stampLeft + size + clearance, y + size + clearance))
            continue;
          let stamp = roll;
          if (scatter.totalWeight > 0) {
            stamp = 0;
            while (roll >= scatter.rarity![stamp].weight) roll -= scatter.rarity![stamp++].weight;
          }
          for (let sy = Math.max(0, y0 - y); sy < Math.min(size, y1 - y); sy++)
            for (let sx = Math.max(0, x0 - stampLeft); sx < Math.min(size, x1 - stampLeft); sx++) {
              const from = (sy * art.width + stamp * size + sx) * 4;
              if (art.rgba[from + 3] < 128) continue;
              pixels.set(art.rgba.subarray(from, from + 4), ((y + sy) * texelsWide + stampLeft + sx) * 4);
            }
        }
      });

      // Exposed grass in the alpha, fading out inland; mud banks are not grass.
      if (inland)
        for (let y = y0; y < y1; y++)
          for (let x = x0; x < x1; x++) {
            const at = (y - bottom) * spanX + x - left;
            const grass = materials[at] === GRASS && heights[at] >= SEA_LEVEL && (!marks || marks.patch[at] === NO_PATCH);
            const exposure = grass
              ? f(1 - clamp(f(f(inland[y * texelsWide + x] - 2 * TEXELS_PER_TILE) / (4 * TEXELS_PER_TILE)), 0, 1))
              : 0;
            pixels[(y * texelsWide + x) * 4 + 3] = roundToInt(f(exposure * 255));
          }

      function covered(material: number, fromX: number, fromY: number, toX: number, toY: number) {
        if (fromX < 0 || fromY < 0 || toX > texelsWide || toY > texelsHigh) return false;
        for (let y = fromY; y < toY; y++)
          for (let x = fromX; x < toX; x++) if (materials[(y - bottom) * spanX + x - left] !== material) return false;
        return true;
      }
    },
  };
}
