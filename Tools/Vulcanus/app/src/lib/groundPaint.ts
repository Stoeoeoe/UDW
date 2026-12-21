import { CELLS_PER_TILE } from './groundWeights';

/**
 * The ground's art as Unity paints it (`GroundPainter`, `TerrainHeightField`, `MapTerrain`), ported exactly so the game
 * view shows the same texels: every value is worked in 32-bit floats as Unity works it, and the hashes are the same.
 * One texel per world texel (16 per tile), rows from the south. Built: materials (each cell's one or two materials,
 * rounded sand edges, the per-texel mix of a blend, ground keeping to its level), each material's tile art with its
 * weighted variants and variations, the rim tint where a material borders one stacked lower, pond beds and their
 * banks, and details scattered over each material; on maps with sea the seabed's shelf, each texel's distance inland,
 * shore variations, beach details and the exposed grass in the alpha. Not yet: roads (a later chunk), and patches,
 * which no terrain file can set.
 */

export const TEXELS_PER_TILE = 16;
const TEXELS_PER_CELL = TEXELS_PER_TILE / CELLS_PER_TILE;
/** Unity's `TerrainMapStyle.Seed`. */
export const GROUND_SEED = 1;

/** Unity's `GroundMaterial`, in its order. */
export const GROUND_MATERIALS = ['Sand', 'Dirt', 'Mud', 'Gravel', 'Stone', 'ForestFloor', 'Grass', 'Cobblestone', 'Rock'] as const;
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
}

/** The map as the painter needs it: tile orders as stored (relief from the south, ground weights from the north). */
export interface GroundSource {
  width: number;
  height: number;
  levels: readonly number[];
  slopes: readonly number[];
  ladders: readonly { x: number; y: number }[];
  moisture?: readonly number[];
  /** Each terrain's weight per cell, rows from the north. */
  weights: readonly { terrainId: string; weights: ArrayLike<number> }[];
  /** Each water layer's mask, a byte per texel (0 dry, else the pond), rows from the north. */
  ponds?: readonly ArrayLike<number>[];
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
  const octave = (spacing: number) => {
    const u = f(x / spacing);
    const v = f(y / spacing);
    const x0 = Math.floor(u);
    const y0 = Math.floor(v);
    const fx = smooth(f(u - x0));
    const fy = smooth(f(v - y0));
    const s = (Math.imul(salt, 7919) + Math.trunc(spacing)) | 0;
    return lerp(lerp(hash((x0 + s) | 0, y0), hash((x0 + 1 + s) | 0, y0), fx),
      lerp(hash((x0 + s) | 0, y0 + 1), hash((x0 + 1 + s) | 0, y0 + 1), fx), fy);
  };
  return f(f(f(octave(size) * 2) + octave(f(size / 2))) / 3);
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
 * land from the sea, or with `toOcean` to the sea from land), capped at the range.
 */
function shoreDistances(heights: Float32Array, width: number, height: number, range: number, toOcean: boolean): Float32Array {
  const squared = new Float32Array(width * height);
  for (let i = 0; i < squared.length; i++) squared[i] = (heights[i] < SEA_LEVEL) === toOcean ? 0 : Infinity;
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
  return {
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

/** `MapTerrain.SetGroundWeights` then `RoundSandEdges`. */
function groundCells(source: GroundSource, maps: Maps, materialOf: (terrainId: string) => number): Cells {
  const width = maps.width * CELLS_PER_TILE;
  const height = maps.height * CELLS_PER_TILE;
  const cells: Cells = { width, height, main: new Uint8Array(width * height), blend: new Uint8Array(width * height),
    weight: new Uint8Array(width * height) };
  const used = source.weights.filter(({ weights }) => Array.prototype.some.call(weights, (weight: number) => weight > 0));
  const usedMaterials = used.map(({ terrainId }) => materialOf(terrainId));
  for (let cy = 0; cy < height; cy++)
    for (let cx = 0; cx < width; cx++) {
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
  roundSandEdges(cells, maps);
  return cells;
}

const SAND_WOBBLE = f(0.3);

function roundSandEdges(cells: Cells, maps: Maps) {
  const { width, height } = maps;
  const tiles = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) tiles[y * width + x] = mainAt(cells, x, y);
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

  for (let cy = 0; cy < cells.height; cy++)
    for (let cx = 0; cx < cells.width; cx++) {
      const u = f(f(f(cx + 0.5) / CELLS_PER_TILE) - 0.5);
      const v = f(f(f(cy + 0.5) / CELLS_PER_TILE) - 0.5);
      const x0 = Math.floor(u);
      const y0 = Math.floor(v);
      const fx = f(u - x0);
      const fy = f(v - y0);
      const ownX = Math.trunc(cx / CELLS_PER_TILE);
      const ownY = Math.trunc(cy / CELLS_PER_TILE);
      const own = tiles[ownY * width + ownX];
      // A tile across a cliff counts as the cell's own; the sea and the shore it meets still blend.
      const corner = (x: number, y: number) => {
        const tx = clamp(x, 0, width - 1);
        const ty = clamp(y, 0, height - 1);
        const sameGround = maps.sea[ty * width + tx] || maps.sea[ownY * width + ownX]
          || levelAt(maps, tx, ty) === levelAt(maps, ownX, ownY);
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

/** `GroundPainter.MaterialAt`: the material at a texel, blends mixed by noise, ground kept to its level. */
function materialAt(cells: Cells, maps: Maps, x: number, y: number, height: number, weights: Float32Array): number {
  const level = drawnLevel(maps, x, y, height);
  const source = sourceTile(maps, x, y, level);
  const sourceX = source % maps.width;
  const sourceY = Math.trunc(source / maps.width);
  const u = f(f(f(x + 0.5) / TEXELS_PER_CELL) - 0.5);
  const v = f(f(f(y + 0.5) / TEXELS_PER_CELL) - 0.5);
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const fx = f(u - x0);
  const fy = f(v - y0);
  weights.fill(0);
  for (let corner = 0; corner < 4; corner++) {
    let cx = clamp(x0 + (corner % 2), 0, cells.width - 1);
    let cy = clamp(y0 + Math.trunc(corner / 2), 0, cells.height - 1);
    if (levelAt(maps, Math.trunc(cx / CELLS_PER_TILE), Math.trunc(cy / CELLS_PER_TILE)) !== level) {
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

/**
 * `GroundPainter.PaintBanks` over a span of the world (`width` by `height` texels): a thin ring of wet mud at the
 * waterline, then damp ground in two steps. Returns which texels are mud and how damp each is.
 */
function paintBanks(beds: Uint8Array, left: number, bottom: number, width: number, height: number) {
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

  const mud = new Uint8Array(width * height);
  const damp = new Float32Array(width * height);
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
      if (d <= f(mudWidth + f(grain * 0.5))) mud[index] = 1;
      else if (d <= f(dampWidth + grain))
        damp[index] = f(d - mudWidth) < f(f(f(dampWidth - mudWidth) * f(0.45)) + grain) ? DAMP : DAMP_LIGHT;
    }
  return { mud, damp };
}

/** A map's coast: the whole ground's heights with the seabed's shelf raised, and each texel's distance inland. */
export interface GroundShore {
  heights: Float32Array;
  inland: Float32Array;
}

/**
 * The map's coast as Unity measures it (`TerrainMap`), or null without sea. It follows only the relief and the beach
 * slope, so a painter for the same relief can take it again.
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
  return { heights, inland: shoreDistances(heights, texelsWide, texelsHigh, INLAND_RANGE, true) };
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
  const byMaterial = GROUND_MATERIALS.map((name) => {
    const matching = palette.surfaces.filter((surface) => surface.material === name);
    if (matching.length !== 1) throw new Error(`The terrain palette needs one surface of material ${name}, not ${matching.length}.`);
    const surface = matching[0];
    return { ...surface, variations: surface.variations.map((variation) => ({ ...variation, rule: parseRule(variation.rule),
      patchSize: f(variation.patchSize), coverage: f(variation.coverage) })) };
  });
  const terrainMaterials = new Map<string, number>();
  byMaterial.forEach((surface, material) => surface.mapTerrainIds.forEach((id) => terrainMaterials.set(id, material)));
  const cells = groundCells(source, maps, (terrainId) => {
    const material = terrainMaterials.get(terrainId);
    if (material === undefined) throw new Error(`No terrain surface lists map terrain '${terrainId}'.`);
    return material;
  });
  const priority = byMaterial.map((surface) => surface.edgePriority);
  const texelsWide = maps.width * TEXELS_PER_TILE;
  const texelsHigh = maps.height * TEXELS_PER_TILE;
  const { heights: worldHeights, inland } = shore ?? { heights: null, inland: null };
  const scatters = byMaterial.flatMap((surface, material) => surface.scatter.map((scatter, i) => {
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
  const mud = byMaterial[MUD];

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
      const heights = new Float32Array(spanX * spanY);
      const materials = new Uint8Array(spanX * spanY);
      const spanBeds = beds ? new Uint8Array(spanX * spanY) : null;
      for (let y = bottom; y < top; y++)
        for (let x = left; x < right; x++) {
          const at = (y - bottom) * spanX + x - left;
          heights[at] = worldHeights ? worldHeights[y * texelsWide + x] : texelHeight(maps, x, y);
          materials[at] = materialAt(cells, maps, x, y, heights[at], weights);
          if (spanBeds && beds![y * texelsWide + x]) {
            spanBeds[at] = 1;
            materials[at] = MUD;
          }
        }
      const materialOf = (x: number, y: number) =>
        materials[(clamp(y, 0, texelsHigh - 1) - bottom) * spanX + clamp(x, 0, texelsWide - 1) - left];
      const banks = spanBeds ? paintBanks(spanBeds, left, bottom, spanX, spanY) : null;

      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) {
          const own = materialOf(x, y);
          const surface = byMaterial[own];
          let art = surface.art;
          let tileWeights = surface.tileWeights;
          for (let v = 0; v < surface.variations.length; v++) {
            const variation = surface.variations[v];
            if (variation.rule) {
              const value = variation.rule.input === 'height'
                ? heights[(y - bottom) * spanX + x - left]
                : variation.rule.input === 'shore'
                  ? inland ? f(inland[y * texelsWide + x] / TEXELS_PER_TILE) : NaN
                  : source.moisture?.length
                    ? f(source.moisture[Math.trunc(y / TEXELS_PER_TILE) * maps.width + Math.trunc(x / TEXELS_PER_TILE)])
                    : NaN;
              if (!(variation.rule.lessThan ? value < variation.rule.threshold : value > variation.rule.threshold)) continue;
            }
            if (variation.coverage < 1 && noise(x >> 1, y >> 1, f(f(variation.patchSize * TEXELS_PER_TILE) / 2),
              (GROUND_SEED + own * 101 + v * 31) | 0) <= threshold(variation.coverage)) continue;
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
          if (!banks) continue;
          const at = (y - bottom) * spanX + x - left;
          if (banks.mud[at]) {
            // Wet mud: the mud's own art, darker.
            const mudTile = weightedVariant(Math.trunc(x / TEXELS_PER_TILE), Math.trunc(y / TEXELS_PER_TILE), MUD,
              Math.trunc(mud.art.width / TEXELS_PER_TILE), mud.tileWeights);
            const mudFrom = ((y % TEXELS_PER_TILE) * mud.art.width + mudTile * TEXELS_PER_TILE + (x % TEXELS_PER_TILE)) * 4;
            for (let channel = 0; channel < 3; channel++)
              pixels[to + channel] = Math.trunc(Math.min(255, f(mud.art.rgba[mudFrom + channel] * f(0.82))));
            pixels[to + 3] = mud.art.rgba[mudFrom + 3];
          }
          if (banks.damp[at] > 0) {
            // Damp ground: darker and a little greener (`Color32.Lerp`). Unity casts these sums to bytes unrounded.
            const t = clamp(f(banks.damp[at] / DAMP), 0, 1);
            [f(0.68), f(0.8), f(0.74)].forEach((darken, channel) => {
              const colour = pixels[to + channel];
              pixels[to + channel] = Math.trunc(colour + (Math.trunc(colour * darken) - colour) * t);
            });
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
          if (scatter.clumpSize > 0
            && noise(x, y, f(scatter.clumpSize * TEXELS_PER_TILE), scatter.salt) <= threshold(scatter.clumpAmount)) continue;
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
            const grass = materials[at] === GRASS && heights[at] >= SEA_LEVEL && !banks?.mud[at];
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
