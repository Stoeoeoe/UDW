import type { Map as GameMap, MapRelief } from '../types/schema';
import { CELLS_PER_TILE } from './groundWeights';
import { heightAt } from './islandRelief';
import { groundTexels, TEXELS_PER_TILE } from './rockHeights';
import { tileLevels } from './reliefCells';
import { groundLevelAt } from './cliffLine';
import type { RockType } from './rockTypes';
import { standRocks, type StandingRocks } from './standingRocks';
import { useTerrainStore } from '../store/useTerrainStore';

/** Rock surface points per tile each way. */
export const ROCK_GRID = 8;
/** The painted shape's slope (rise per tile across) where layers start to show, and where they show fully. */
const LAYERS_FROM = 0.6;
const LAYERS_FULL = 1.4;
/** Rock whose painted shape rises more than this per tile across shows as rock, not as the ground painted on it. */
const STEEP = 1;
/** The narrowest a top may be to show the ground, as grid points each way from its middle; slivers between rocks do not. */
const TOP_REACH = 7;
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
  /** Each point's height before rocks were stood on it: the mountain's own shape, which faces are shaded by. */
  faces: Float32Array;
  /** 1 where a standing rock raises the mountain, 2 where it stands on the ground beside it, 0 elsewhere. */
  standing: Uint8Array;
  /** Each type's rocks, its rubble and the rocks filling between them, in the order of `types`. */
  rocks: { rocks: StandingRocks; rubble: StandingRocks; fill: StandingRocks }[];
  /** How far each point's rock stands above the ground, in tiles; 0 where it is not rock. */
  above: Float32Array;
  /** 1 where the point is rock. */
  rock: Uint8Array;
  /** How high the connected rock a point is part of rises over the ground at most, in tiles, before rocks stood on it; 0 off it. */
  mountains: Float32Array;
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
/** The surface last built and what it was built from. */
let latestSurface: { map: GameMap; relief: MapRelief; listed: RockType[]; surface: RockSurface | null } | null = null;

/**
 * The map's rock surface, or null when it has none; built once per relief and list of rock types, and the same one while
 * a new relief changes only what the surface does not follow, such as the rocks placed on their own. The types come
 * from the terrain palette, so a map with rock needs the palette loaded.
 */
export function rockSurface(map: GameMap): RockSurface | null {
  const relief = map.relief;
  if (!relief?.rockHeights) return null;
  const listed = useTerrainStore.getState().palette?.rockTypes;
  if (!listed) throw new Error(`Map '${map.id}' has rock, but the terrain palette is not loaded.`);
  let built = surfaces.get(relief);
  if (built?.listed !== listed) {
    const known = latestSurface?.listed === listed && sameRock(latestSurface, map);
    if (!known) latestSurface = { map, relief, listed, surface: buildRockSurface(map, listed) };
    surfaces.set(relief, built = { listed, surface: latestSurface!.surface });
  }
  return built.surface;
}

/** Whether `buildRockSurface` makes the same of the map with that relief and of `next`. */
function sameRock({ map, relief }: { map: GameMap; relief: MapRelief }, next: GameMap) {
  if (map.id !== next.id || map.width !== next.width || map.height !== next.height) return false;
  // The ladders shape the ground the rock stands on, as they do the cliffs' lines.
  if (JSON.stringify(relief.ladders) !== JSON.stringify(next.relief!.ladders)) return false;
  return (['rockHeights', 'rockTypes', 'levelCells', 'slopes'] as const).every((part) => {
    const [before, after] = [relief[part]!, next.relief![part]!];
    return before === after || (before.length === after.length && before.every((value, index) => value === after[index]));
  });
}

/** The rock's height at a map point in tiles from the south-west, between the grid's points; NaN where no rock is. */
export function rockHeightAt(surface: RockSurface, x: number, north: number): number {
  const u = Math.min(Math.max(x * ROCK_GRID, 0), surface.columns - 1.001);
  const v = Math.min(Math.max(north * ROCK_GRID, 0), surface.rows - 1.001);
  const column = Math.floor(u);
  const row = Math.floor(v);
  const { rock, heights } = surface;
  const south = row * surface.columns + column;
  const above = south + surface.columns;
  if (!rock[south] && !rock[south + 1] && !rock[above] && !rock[above + 1]) return NaN;
  const a = heights[south];
  const b = heights[south + 1];
  const c = heights[above];
  const d = heights[above + 1];
  const fu = u - column;
  const fv = v - row;
  return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv;
}

/** 1 for each texel of the map, rows from the south, that rock stands over: the footprint the game takes from its bake. */
export function rockFootprint(surface: RockSurface, width: number, height: number): Uint8Array {
  const [wide, high] = [width * TEXELS_PER_TILE, height * TEXELS_PER_TILE];
  const covered = new Uint8Array(wide * high);
  for (let y = 0; y < high; y++)
    for (let x = 0; x < wide; x++)
      if (rockHeightAt(surface, (x + 0.5) / TEXELS_PER_TILE, (y + 0.5) / TEXELS_PER_TILE) > 0) covered[y * wide + x] = 1;
  return covered;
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
        : tileLevels(relief, width)[tile] < 0 ? SEA_TOP : ground[stored] / TEXELS_PER_TILE;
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
    for (let t = 0; t < count; t++) {
      found[t] = between(shares[t], column, row);
      sum += found[t]; // As stored, so a type on its own has a share of exactly 1.
    }
    if (sum > 0) for (let t = 0; t < count; t++) into[offset + t] = found[t] / sum;
    return sum > 0;
  };
  const seed = hashText(map.id);
  const { east: warpEast, north: warpNorth, wander: wanderNoise, crag: cragNoise } = mapNoise(seed, columns, rows);
  const step = 1 / ROCK_GRID;
  // The shape is read a little to one side of each point, so its outline is ragged, not the painted curve.
  const shape = new Float32Array(columns * rows);
  const reach = new Float32Array(columns * rows);
  // The shape as painted, unwarped: its slope decides where layers show and where the ground shows on top.
  const painted = new Float32Array(columns * rows);
  // Each point's types, as read where its shape is read, so they follow its outline; away from all rock, as read at the
  // point; away from that too, an even share until a rock stands beside it.
  const weights = new Float32Array(columns * rows * count);
  const wanders = new Float32Array(columns * rows * count);
  const typed = new Uint8Array(columns * rows);
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const index = row * columns + column;
      const offset = index * count;
      if (shareAt(column, row, weights, offset)) typed[index] = 1;
      else weights.fill(1 / count, offset, offset + count);
      let warp = 0;
      for (let t = 0; t < count; t++) warp += weights[offset + t] * types[t].warp;
      const across = column + warp * ROCK_GRID * warpEast[index];
      const along = row + warp * ROCK_GRID * warpNorth[index];
      shape[index] = between(tops, across, along);
      painted[index] = between(tops, column, row);
      reach[index] = between(excess, across, along);
      if (shareAt(across, along, weights, offset)) typed[index] = 1;
      const noise = wanderNoise[index];
      for (let t = 0; t < count; t++) wanders[offset + t] = noise * types[t].layerWander * types[t].layerHeight;
    }

  const heights = new Float32Array(columns * rows);
  const above = new Float32Array(columns * rows);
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
      broadTop[index] = Number(slope <= STEEP && between(excess, column, row) >= layerHeight && tileLevels(relief, width)[tile] >= 0);
      // Crags mostly on the faces, shallower where the rock is thin, so its rim breaks up too but gentle tops stay calm.
      const ragged = layered * broken
        + (0.25 + 0.75 * layered) * Math.min(1, reach[index] * 2) * crags * cragNoise[index];
      // Low rock is lifted, so the mountain ends in a small wall, not in a film on the ground or the sea.
      const thickness = shape[index] + ragged - floor;
      const top = floor + thickness + LOW_LIFT * smoothstep(THIN / 2, 2 * THIN, thickness) * (1 - smoothstep(0.6, 1.6, thickness));
      layering[index] = layered;
      if (top <= floor + 1e-3) continue;
      heights[index] = top;
      above[index] = top - floor;
      rock[index] = 1;
    }
  coverTerraces(heights, above, rock, weights, count, columns, rows);
  const faces = heights.slice();
  const isRock = rock.slice();
  keepBroad(broadTop, columns, rows, TOP_REACH);
  const standing = new Uint8Array(columns * rows);
  const aboveBefore = above.slice();
  const mountains = mountainHeights(above, columns);
  const rocks = types.map((type, t) => {
    const stand = (kind: 'main' | 'rubble' | 'fill', before: StandingRocks[]) => standRocks(type, kind, before, {
      grid: ROCK_GRID, columns, rows, types: count, type: t, faces, isRock, layered: layering, broadTop, weights, heights, above, aboveBefore, rock, standing, mountains },
    (column, cell, purpose) => (lattice(column, cell, seed + 211 + 26 * t + (kind === 'rubble' ? 13 : kind === 'fill' ? 7 : 0) + 1009 * purpose) + 1) / 2);
    const main = stand('main', []);
    const fill = stand('fill', [main]);
    return { rocks: main, fill, rubble: stand('rubble', [main, fill]) };
  });
  keepBroad(broadTop, columns, rows, TOP_REACH);
  keepEnclosed(above, rock, columns, rows);
  sink(heights, faces, above, rock, weights, count, columns, rows, seed);
  // The foot of a rock that stands out past the painted rock ends in the rock's own types.
  for (let index = 0; index < rock.length; index++) {
    if (!rock[index]) continue;
    const column = index % columns;
    for (let r = index - column - columns; r <= index - column + columns; r += columns)
      for (let c = Math.max(0, column - 1); c <= Math.min(columns - 1, column + 1); c++) {
        const beside = r + c;
        if (r < 0 || beside >= rock.length || rock[beside] || typed[beside]) continue;
        weights.copyWithin(beside * count, index * count, (index + 1) * count);
        typed[beside] = 1;
      }
  }
  return { types, columns, rows, heights, faces, standing, rocks, above, rock, mountains, broadTop, weights, wander: wanders, layered: layering };
}

interface MapNoise { seed: number; columns: number; rows: number; east: Float64Array; north: Float64Array; wander: Float64Array; crag: Float64Array }
let latestNoise: MapNoise | null = null;

/** The noise a map's rock is shaped by at each grid point. It follows only the map, so it is kept while that map is edited. */
function mapNoise(seed: number, columns: number, rows: number): MapNoise {
  if (latestNoise?.seed === seed && latestNoise.columns === columns && latestNoise.rows === rows) return latestNoise;
  const field = (size: number, salt: number) => Float64Array.from({ length: columns * rows }, (_, index) =>
    fractalNoise(((index % columns) / ROCK_GRID) * size, (Math.floor(index / columns) / ROCK_GRID) * size, seed + salt, 2));
  return latestNoise = { seed, columns, rows, east: field(0.5, 2), north: field(0.5, 3), wander: field(0.6, 0), crag: field(0.8, 1) };
}

/** For each point of rock, how high the connected rock it is part of rises `above` the ground at most; 0 elsewhere. */
function mountainHeights(above: Float32Array, columns: number): Float32Array {
  const mountains = new Float32Array(above.length);
  for (let start = 0; start < above.length; start++) {
    if (above[start] <= 0 || mountains[start]) continue;
    const mountain = [start];
    let highest = above[start];
    mountains[start] = highest;
    for (let next = 0; next < mountain.length; next++) {
      const index = mountain[next];
      const column = index % columns;
      for (const beside of [column > 0 ? index - 1 : -1, column < columns - 1 ? index + 1 : -1, index - columns, index + columns]) {
        if (beside < 0 || beside >= above.length || above[beside] <= 0 || mountains[beside]) continue;
        mountains[beside] = above[beside];
        highest = Math.max(highest, above[beside]);
        mountain.push(beside);
      }
    }
    for (const index of mountain) mountains[index] = highest;
  }
  return mountains;
}

/**
 * Wraps the rock round every terrace it stands on, `TERRACE_COVER` tiles past its edge and at least `TERRACE_LIFT` over
 * its top: the game draws terraces with outlines that wander by about that much, which would show through the rock.
 * A terrace's edge that stands bare in a narrow slit between rock is covered too.
 */
function coverTerraces(heights: Float32Array, above: Float32Array, rock: Uint8Array, weights: Float32Array, count: number,
  columns: number, rows: number) {
  const reach = Math.round(TERRACE_COVER * ROCK_GRID);
  const [before, was] = [heights.slice(), rock.slice()];
  const ground = before.map((height, index) => height - above[index]);
  const highest = highestNear(ground.map((height, index) => was[index] ? height : -Infinity), columns, rows, reach);
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const index = row * columns + column;
      if (highest[index] < ground[index] + 0.5) continue;
      let top = before[index];
      let from = -1;
      for (let r = Math.max(0, row - reach); r <= Math.min(rows - 1, row + reach); r++)
        for (let c = Math.max(0, column - reach); c <= Math.min(columns - 1, column + reach); c++) {
          const other = r * columns + c;
          if (!was[other] || ground[other] < ground[index] + 0.5 || Math.hypot(r - row, c - column) > reach) continue;
          const covered = was[index] ? ground[other] + TERRACE_LIFT : Math.max(before[other], ground[other] + TERRACE_LIFT);
          if (covered > top) [top, from] = [covered, other];
        }
      if (from < 0) continue;
      heights[index] = top;
      above[index] = top - ground[index];
      if (was[index]) continue;
      rock[index] = 1;
      for (let t = 0; t < count; t++) weights[index * count + t] = weights[from * count + t];
    }
  const wrapped = rock.slice();
  const rockBeside = (index: number, position: number, length: number, stride: number) => {
    for (let away = 1; away <= Math.min(SLIT, length - 1 - position); away++) if (wrapped[index + away * stride]) return index + away * stride;
    return -1;
  };
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const index = row * columns + column;
      if (wrapped[index]) continue;
      const [east, north] = [rockBeside(index, column, columns, 1), rockBeside(index, row, rows, columns)];
      const [west, south] = [rockBeside(index, columns - 1 - column, columns, -1), rockBeside(index, rows - 1 - row, rows, -columns)];
      const from = east >= 0 && west >= 0 ? east : north >= 0 && south >= 0 ? north : -1;
      const across = from === east ? west : south;
      // Only a terrace's step: elsewhere the ground between rock is part of its ragged rim.
      if (from < 0 || Math.min(ground[from], ground[across]) > ground[index] - 0.5) continue;
      heights[index] = ground[index] + TERRACE_LIFT;
      above[index] = TERRACE_LIFT;
      rock[index] = 1;
      for (let t = 0; t < count; t++) weights[index * count + t] = weights[from * count + t];
    }
}
/**
 * Carries the rock on under the sea it stands in: down to `SUNK_DEPTH` tiles under the surface, sloping out from its foot
 * more or less steeply along it. Its thin rim at the waterline goes under with it.
 */
function sink(heights: Float32Array, faces: Float32Array, above: Float32Array, rock: Uint8Array, weights: Float32Array,
  count: number, columns: number, rows: number, seed: number) {
  const reach = Math.ceil(SUNK_REACH * ROCK_GRID) + 2;
  const solid = rock.map((is, index) => Number(is && above[index] > THIN));
  // How far each sea point near the rock lies from it, in tiles, and the rock's nearest point: spread from the rock's edge.
  const away = new Float32Array(rock.length).fill(Infinity);
  const nearest = new Int32Array(rock.length);
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const index = row * columns + column;
      if (!solid[index]) continue;
      if (solid[index - 1] && solid[index + 1] && solid[index - columns] && solid[index + columns]) continue;
      for (let r = Math.max(0, row - reach); r <= Math.min(rows - 1, row + reach); r++)
        for (let c = Math.max(0, column - reach); c <= Math.min(columns - 1, column + reach); c++) {
          const other = r * columns + c;
          if (solid[other] || heights[other] - above[other] >= 0) continue;
          // The camera sees the front's whole depth, so it drops steeply; the other sides slope out to be seen at all.
          const distance = Math.hypot((row - r) * (row > r ? SUNK_FRONT : 1), column - c) / ROCK_GRID;
          if (distance < away[other]) [away[other], nearest[other]] = [distance, index];
        }
    }
  for (let index = 0; index < away.length; index++) {
    if (away[index] === Infinity) continue;
    const slope = SUNK_REACH * (0.85 + 0.15 * fractalNoise((index % columns) / ROCK_GRID, Math.floor(index / columns) / ROCK_GRID, seed + 5, 2));
    // The ground just past the rock lies as deep, so the rock's edge does not climb back to the surface.
    heights[index] = faces[index] = SEA_TOP - SUNK_DEPTH * Math.min(1, away[index] / slope);
    rock[index] = Number(away[index] <= slope);
    above[index] = rock[index] ? SUNK_ABOVE : 0;
    for (let t = 0; rock[index] && t < count; t++) weights[index * count + t] = weights[nearest[index] * count + t];
  }
}
/** How far out from its foot the rock goes on under the sea at most, and how deep under the surface, in tiles. */
const SUNK_REACH = 1.7;
const SUNK_DEPTH = 1;
/** How much steeper it drops on its south side. */
const SUNK_FRONT = 5;
/** How far sunken rock counts as standing above the ground, in tiles: enough for the art to draw it, as the rock's foot. */
const SUNK_ABOVE = 0.3;

/** The widest slit between rock that is covered, in grid points to either side. */
const SLIT = 2;
const TERRACE_COVER = 0.5;
const TERRACE_LIFT = 0.2;

/** How much low rock is lifted at most, in tiles. */
const LOW_LIFT = 0.55;

/** Rock no thicker than this, in tiles, is left out of the art where it is the mountain's rim on the ground. */
export const THIN = 0.12;

/** Counts thin rock that no thin rim joins to the open ground as thick enough to draw: it would be a hole in the mountain. */
function keepEnclosed(above: Float32Array, rock: Uint8Array, columns: number, rows: number) {
  const thin = (index: number) => !rock[index] || above[index] <= THIN;
  const open = new Uint8Array(above.length);
  const reached: number[] = [];
  const reach = (index: number) => {
    if (open[index] || !thin(index)) return;
    open[index] = 1;
    reached.push(index);
  };
  for (let index = 0; index < above.length; index++) if (!rock[index]) reach(index);
  while (reached.length) {
    const index = reached.pop()!;
    const column = index % columns;
    if (column > 0) reach(index - 1);
    if (column < columns - 1) reach(index + 1);
    if (index >= columns) reach(index - columns);
    if (index < columns * (rows - 1)) reach(index + columns);
  }
  for (let index = 0; index < above.length; index++) if (rock[index] && !open[index] && thin(index)) above[index] = THIN + 0.01;
}

/** The sea's surface, as the game view's terrain draws it. */
export const SEA_TOP = -1 / 16;

/** A height broken into layers: a ledge, then a riser up to the next layer. */
function layers(height: number, layerHeight: number, ledge: number) {
  const layer = Math.floor(height / layerHeight);
  const within = height / layerHeight - layer;
  return (layer + (within < ledge ? 0 : (within - ledge) / (1 - ledge))) * layerHeight;
}

/** A point of a tile or on its edge, kept just inside it. */
const clampInto = (at: number, tile: number) => Math.min(Math.max(at, tile + 1e-3), tile + 1 - 1e-3);

/** The ground's top at a map point in tiles; on an edge between tiles, the higher one's, so rock never dips under a wall. */
function groundAt(map: GameMap, x: number, north: number) {
  const { width, height, relief } = map;
  const levels = tileLevels(relief!, width);
  const columns = Number.isInteger(x) ? [x - 1, x] : [Math.floor(x)];
  const rows = Number.isInteger(north) ? [north - 1, north] : [Math.floor(north)];
  let top = -Infinity;
  for (const column of columns)
    for (const row of rows) {
      if (column < 0 || row < 0 || column >= width || row >= height) continue;
      const tile = row * width + column;
      const value = levels[tile] < 0 ? SEA_TOP
        : relief!.slopes[tile] ? heightAt(levels, relief!.slopes, tile, Math.min(1, x - column), Math.min(1, north - row))
          : groundLevelAt(width, height, relief!, clampInto(x, column), clampInto(north, row));
      top = Math.max(top, value);
    }
  return top;
}

/** Clears the set points of a grid that lie in no wholly set square reaching `reach` points each way from its middle. */
function keepBroad(field: Uint8Array, columns: number, rows: number, reach: number) {
  const kept = new Uint8Array(field.length);
  for (let row = reach; row < rows - reach; row++)
    for (let column = reach; column < columns - reach; column++) {
      let whole = true;
      for (let r = row - reach; whole && r <= row + reach; r++)
        for (let c = column - reach; whole && c <= column + reach; c++) whole = field[r * columns + c] === 1;
      if (whole) for (let r = row - reach; r <= row + reach; r++) kept.fill(1, r * columns + column - reach, r * columns + column + reach + 1);
    }
  field.set(kept);
}

/** The highest value of a row-major field up to `reach` points away, across and north. */
function highestNear(field: Float32Array, columns: number, rows: number, reach: number): Float32Array {
  const across = new Float32Array(field.length);
  const both = new Float32Array(field.length);
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      let highest = -Infinity;
      for (let c = Math.max(0, column - reach); c <= Math.min(columns - 1, column + reach); c++) highest = Math.max(highest, field[row * columns + c]);
      across[row * columns + column] = highest;
    }
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      let highest = -Infinity;
      for (let r = Math.max(0, row - reach); r <= Math.min(rows - 1, row + reach); r++) highest = Math.max(highest, across[r * columns + column]);
      both[row * columns + column] = highest;
    }
  return both;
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

/** Value noise from about -1 to 1 over `octaves` octaves, each twice as fine and half as strong as the last. */
export function fractalNoise(x: number, y: number, seed: number, octaves: number) {
  let sum = 0;
  let amplitude = 0.55;
  for (let octave = 0; octave < octaves; octave++) {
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
export function lattice(x: number, y: number, seed: number) {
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
