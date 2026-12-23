import type { MapRelief } from '../types/schema';
import { heightAt } from './islandRelief';
import { lattice, SEA_TOP } from './rockMesh';

/**
 * Where the cliffs of a map run, and so where its ground ends: the one source of that for drawing, and later for the
 * export and collision. Flat ground of different levels meets in a line through the middles of the tile edges between
 * them, so it runs straight and diagonally, wandering a little but not where it turns. Beside ramps and ladders it
 * follows the tile edges.
 * Everything here depends only on the tiles near a place.
 */
export interface CliffPoint {
  /** In tiles from the map's south-west corner. */
  x: number;
  north: number;
  /** The height of the ground above the cliff and below it, in levels; below a shore it is the sea's surface. */
  top: number;
  below: number;
  /**
   * Where the line turns: the sine of the angle between the way in and the way out, positive round an outer corner of
   * the higher ground and negative in an inner one. Absent where it runs on.
   */
  turn?: number;
  /** Set on the sloping side walls of a ramp (`rampSides`). */
  ramp?: boolean;
}

/** A short piece of cliff. The higher ground is on the left of the way along it, the drop on the right. */
export type CliffLine = CliffPoint[];

/** The columns and rows of tiles from `x0, y0` up to, but not with, `x1, y1`. */
export type TileArea = readonly [x0: number, y0: number, x1: number, y1: number];

/** Pixels of ground to a tile. */
export const CLIFF_PIXELS = 16;
/** How far a point of the line wanders from its place at most, each way, in tiles. */
const WANDER = 1.75 / CLIFF_PIXELS;

interface Ground {
  width: number;
  height: number;
  relief: MapRelief;
  ladderTiles: ReadonlySet<number>;
}

type Point = [number, number];

function groundOf(width: number, height: number, relief: MapRelief): Ground {
  const ladderTiles = new Set(relief.ladders.flatMap(({ x, y }) => [y * width + x, (y + 1) * width + x]));
  return { width, height, relief, ladderTiles };
}

/** The tile at a column and row; beyond the map's edge the ground goes on as it is there. */
const tileAt = ({ width, height }: Ground, column: number, row: number) =>
  Math.min(Math.max(row, 0), height - 1) * width + Math.min(Math.max(column, 0), width - 1);

const levelOf = ({ relief }: Ground, tile: number) => Math.max(relief.levels[tile], 0);

/** Ramps and ladders keep the cliffs beside them on the tile edges. */
const isStraight = ({ relief, ladderTiles }: Ground, tile: number) => relief.slopes[tile] !== 0 || ladderTiles.has(tile);

// A cell lies between four tile centres: cell (i, j) reaches from (i + 0.5, j + 0.5) a tile east and north. Its corners
// run anticlockwise from the south-west, and side k lies between corner k and the next.
const CORNERS: readonly Point[] = [[0, 0], [1, 0], [1, 1], [0, 1]];

const cornerTiles = (ground: Ground, i: number, j: number) => CORNERS.map(([dx, dy]) => tileAt(ground, i + dx, j + dy));

const isStraightCell = (ground: Ground, i: number, j: number) =>
  cornerTiles(ground, i, j).some((tile) => isStraight(ground, tile));

const sidePoint = (i: number, j: number, side: number): Point => {
  const [[ax, ay], [bx, by]] = [CORNERS[side], CORNERS[(side + 1) % 4]];
  return [i + 0.5 + (ax + bx) / 2, j + 0.5 + (ay + by) / 2];
};

/** A point of the line where it is drawn. It depends only on where it is, so lines that share it still meet. */
function wandered(ground: Ground, [x, north]: Point): Point {
  if (turnAt(ground, [x, north]) !== 0) return [x, north];
  for (let i = Math.ceil(x - 1.5); i <= Math.floor(x - 0.5); i++)
    for (let j = Math.ceil(north - 1.5); j <= Math.floor(north - 0.5); j++)
      if (isStraightCell(ground, i, j)) return [x, north];
  const offset = (seed: number) => lattice(Math.round(x * 4), Math.round(north * 4), seed) * WANDER;
  return [x + offset(7001), north + offset(7002)];
}

/** The segments of a cell's line round the corners that are high: from a side to a side, high ground on the left. */
function cellSegments(high: readonly boolean[]): [number, number][] {
  const segments: [number, number][] = [];
  for (let side = 0; side < 4; side++) {
    if (!high[side] || high[(side + 1) % 4]) continue;
    // The first side clockwise from here that goes from low to high: two high corners across a cell stay apart.
    for (let back = 1; back < 4; back++) {
      const end = (side + 4 - back) % 4;
      if (!high[end] && high[(end + 1) % 4]) {
        segments.push([side, end]);
        break;
      }
    }
  }
  return segments;
}

const sine = ([ax, ay]: Point, [bx, by]: Point) => {
  const value = (ax * by - ay * bx) / (Math.hypot(ax, ay) * Math.hypot(bx, by));
  return Math.abs(value) < 1e-6 ? 0 : value;
};

/**
 * How the line turns at a point in the middle of a tile edge, where the lines of the two cells meet: of the highest
 * cliff that crosses the edge. Zero anywhere else.
 */
function turnAt(ground: Ground, [x, north]: Point): number {
  const upright = Number.isInteger(x) && !Number.isInteger(north);
  if (!upright && !(Number.isInteger(north) && !Number.isInteger(x))) return 0;
  // The two cells that share the point, and the side of each it lies on.
  const cells = upright
    ? [[x - 1, north - 1.5, 2], [x - 1, north - 0.5, 0]]
    : [[x - 1.5, north - 1, 1], [x - 0.5, north - 1, 3]];
  const [i, j, side] = cells[0];
  const tiles = cornerTiles(ground, i, j);
  const level = Math.max(levelOf(ground, tiles[side]), levelOf(ground, tiles[(side + 1) % 4]));
  let [way, on]: (Point | null)[] = [null, null];
  for (const [ci, cj, shared] of cells) {
    const high = cornerTiles(ground, ci, cj).map((tile) => levelOf(ground, tile) >= level);
    for (const [from, to] of cellSegments(high)) {
      if (from !== shared && to !== shared) continue;
      const [a, b] = [sidePoint(ci, cj, from), sidePoint(ci, cj, to)];
      if (to === shared) way = [b[0] - a[0], b[1] - a[1]];
      else on = [b[0] - a[0], b[1] - a[1]];
    }
  }
  return way && on ? sine(way, on) : 0;
}

/** The lines of the cells whose tiles reach into `area`, and the sides of its ramps. */
export function cliffLines(width: number, height: number, relief: MapRelief, area: TileArea = [0, 0, width, height]): CliffLine[] {
  const ground = groundOf(width, height, relief);
  const lines: CliffLine[] = [];
  const onMap = ([x, north]: Point, top: number, below: number, turn = 0): CliffPoint => ({
    x: Math.min(Math.max(x, 0), width),
    north: Math.min(Math.max(north, 0), height),
    top,
    below,
    ...(turn !== 0 && { turn }),
  });
  for (let j = area[1] - 1; j < area[3]; j++)
    for (let i = area[0] - 1; i < area[2]; i++) {
      const tiles = cornerTiles(ground, i, j);
      const levels = tiles.map((tile) => levelOf(ground, tile));
      if (levels.every((level) => level === levels[0])) continue;
      const straight = tiles.some((tile) => isStraight(ground, tile));
      for (const level of new Set(levels.filter((value) => value > 0))) {
        for (const segment of cellSegments(levels.map((value) => value >= level))) {
          // The two tiles each end lies between: the higher and the lower ground there.
          const ends = segment.map((side) => {
            const [a, b] = [tiles[side], tiles[(side + 1) % 4]];
            const [upper, lower] = levelOf(ground, a) >= levelOf(ground, b) ? [a, b] : [b, a];
            return {
              point: sidePoint(i, j, side),
              owned: levelOf(ground, upper) === level,
              ramp: relief.slopes[a] !== 0 || relief.slopes[b] !== 0,
              below: relief.levels[lower] < 0 ? SEA_TOP : relief.levels[lower],
            };
          });
          if (straight) {
            const centre: Point = [i + 1, j + 1];
            const [start, end] = [ends[0].point, ends[1].point];
            const bend = sine([centre[0] - start[0], centre[1] - start[1]], [end[0] - centre[0], end[1] - centre[1]]);
            // Each half runs along one tile edge; a ramp's own sides are drawn below.
            ends.forEach((end, at) => {
              if (!end.owned || end.ramp) return;
              const half = [
                onMap(end.point, level, end.below, turnAt(ground, end.point)),
                onMap(centre, level, end.below, bend),
              ];
              if (at === 1) half.reverse();
              lines.push(half);
            });
            continue;
          }
          // Where a lower cliff leaves a higher one, its piece starts on the higher line.
          if (!ends[0].owned && !ends[1].owned) continue;
          const [from, to] = ends;
          const middle: Point = [(from.point[0] + to.point[0]) / 2, (from.point[1] + to.point[1]) / 2];
          lines.push([
            onMap(wandered(ground, from.point), level, from.below, turnAt(ground, from.point)),
            onMap(wandered(ground, middle), level, (from.below + to.below) / 2),
            onMap(wandered(ground, to.point), level, to.below, turnAt(ground, to.point)),
          ]);
        }
      }
    }
  return [...lines, ...rampSides(ground, area)];
}

// A ramp's four edges: the neighbour, the edge's ends walked with that neighbour on the left, in the ramp's own tile.
const RAMP_EDGES = [
  { dx: 0, dy: 1, ends: [[0, 1], [1, 1]] },
  { dx: 0, dy: -1, ends: [[1, 0], [0, 0]] },
  { dx: 1, dy: 0, ends: [[1, 1], [1, 0]] },
  { dx: -1, dy: 0, ends: [[0, 0], [0, 1]] },
] as const;

/** Where a ramp's top and the ground beside it do not meet: a wall along the tile edge, sloping with the ramp. */
function rampSides({ width, height, relief }: Ground, [x0, y0, x1, y1]: TileArea): CliffLine[] {
  const { levels, slopes } = relief;
  const lines: CliffLine[] = [];
  const top = (tile: number, x: number, y: number) => (levels[tile] < 0 ? SEA_TOP : heightAt(levels, slopes, tile, x, y));
  for (let row = Math.max(y0, 0); row < Math.min(y1, height); row++)
    for (let column = Math.max(x0, 0); column < Math.min(x1, width); column++) {
      const tile = row * width + column;
      if (slopes[tile] === 0) continue;
      for (const { dx, dy, ends } of RAMP_EDGES) {
        const [x, y] = [column + dx, row + dy];
        if (x < 0 || x >= width || y < 0 || y >= height) continue;
        const beside = y * width + x;
        // Two ramps side by side draw their shared edge once.
        if (slopes[beside] !== 0 && beside < tile) continue;
        const points = ends.map(([ex, ey]) => ({
          x: column + ex, north: row + ey, own: top(tile, ex, ey), other: top(beside, ex - dx, ey - dy),
        }));
        if (points.every(({ own, other }) => own === other)) continue;
        const otherHigher = points[0].other + points[1].other > points[0].own + points[1].own;
        const line = points.map(({ x: px, north, own, other }) =>
          ({ x: px, north, top: Math.max(own, other), below: Math.min(own, other), ramp: true }));
        lines.push(otherHigher ? line : line.reverse());
      }
    }
  return lines;
}

/**
 * The level of the ground at each of a tile's pixels, rows from the south, where the cliff lines give it another shape
 * than the tile's square; null where the whole tile keeps its own level. Ramps keep theirs.
 */
export function groundLevels(width: number, height: number, relief: MapRelief, column: number, row: number): Uint8Array | null {
  const ground = groundOf(width, height, relief);
  const tile = row * width + column;
  const own = levelOf(ground, tile);
  if (relief.slopes[tile] !== 0) return null;
  let even = true;
  for (let y = row - 1; y <= row + 1 && even; y++)
    for (let x = column - 1; x <= column + 1 && even; x++) even = levelOf(ground, tileAt(ground, x, y)) === own;
  if (even) return null;

  const pixels = new Uint8Array(CLIFF_PIXELS * CLIFF_PIXELS);
  // The four cells over the tile; a line wanders too little for a cell further off to reach it.
  for (let j = row - 1; j <= row; j++)
    for (let i = column - 1; i <= column; i++) {
      const tiles = cornerTiles(ground, i, j);
      const levels = tiles.map((corner) => levelOf(ground, corner));
      const straight = tiles.some((corner) => isStraight(ground, corner));
      for (const level of new Set(levels.filter((value) => value > 0))) {
        for (const region of highRegions(ground, i, j, levels.map((value) => value >= level), straight))
          fill(pixels, region.map(([x, north]) => [(x - column) * CLIFF_PIXELS, (north - row) * CLIFF_PIXELS]), level);
      }
    }
  return pixels.every((level) => level === own) ? null : pixels;
}

/** The parts of a cell on the high side of its line, as polygons. */
function highRegions(ground: Ground, i: number, j: number, high: readonly boolean[], straight: boolean): Point[][] {
  const corner = (k: number): Point => [i + 0.5 + CORNERS[k][0], j + 0.5 + CORNERS[k][1]];
  if (straight)
    return high.flatMap((isHigh, k) => {
      if (!isHigh) return [];
      const [x, y] = corner(k);
      return [[[x, y], [i + 1, y], [i + 1, j + 1], [x, j + 1]] as Point[]];
    });
  const cut = (from: number, to: number) => {
    const [a, b] = [sidePoint(i, j, from), sidePoint(i, j, to)];
    return [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as Point, b].map((point) => wandered(ground, point));
  };
  const segments = cellSegments(high);
  if (segments.length === 2) return segments.map(([from, to]) => [...cut(from, to), corner(from)]);
  const region: Point[] = [];
  for (let k = 0; k < 4; k++) {
    if (high[k]) region.push(corner(k));
    if (high[k] && !high[(k + 1) % 4]) region.push(...cut(...segments[0]));
  }
  return region.length ? [region] : [];
}

/** Raises to `level` each pixel whose centre lies in the polygon. */
function fill(pixels: Uint8Array, polygon: number[][], level: number) {
  for (let y = 0; y < CLIFF_PIXELS; y++) {
    const at = y + 0.5;
    const cuts: number[] = [];
    polygon.forEach(([ax, ay], index) => {
      const [bx, by] = polygon[(index + 1) % polygon.length];
      if (ay <= at !== by <= at) cuts.push(ax + ((bx - ax) * (at - ay)) / (by - ay));
    });
    cuts.sort((a, b) => a - b);
    for (let k = 0; k + 1 < cuts.length; k += 2)
      for (let x = Math.max(0, Math.ceil(cuts[k] - 0.5)); x < Math.min(CLIFF_PIXELS, cuts[k + 1] - 0.5); x++)
        pixels[y * CLIFF_PIXELS + x] = Math.max(pixels[y * CLIFF_PIXELS + x], level);
  }
}
