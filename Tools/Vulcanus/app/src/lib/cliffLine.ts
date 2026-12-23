import type { MapRelief } from '../types/schema';
import { CELLS_PER_TILE } from './groundWeights';
import { heightAt } from './islandRelief';
import { accessTiles } from './mapElevation';
import { changedTiles, tileLevels } from './reliefCells';
import { SEA_TOP } from './rockMesh';

/**
 * Where the cliffs of a map run, and so where its ground ends: the one source of that for drawing, and later for the
 * export and collision. For each level, the cells at or above it are blurred by their neighbours and the line runs
 * between the cells where that is more than half, so it follows what was drawn at any angle without the cells' steps.
 * Round ramps and ladders the cells count as they are, which keeps the cliff on the tile edge.
 * Everything here depends only on the cells near a place.
 */
export interface CliffPoint {
  /** In tiles from the map's south-west corner. */
  x: number;
  north: number;
  /** The height of the ground above the cliff and below it, in levels; below a shore it is the sea's surface. */
  top: number;
  below: number;
  /** The way the cliff faces here, out over the drop, taken over a stretch of the line. Absent: square to the piece. */
  out?: readonly [number, number];
  /** The sharp bend of the line this point is near. */
  corner?: CliffCorner;
  /** Set on the sloping side walls of a ramp (`rampSides`). */
  ramp?: boolean;
}

export interface CliffCorner {
  /** How far along the line the point lies from the bend, in tiles; negative before it. */
  along: number;
  /** The sine of the angle the line turns by, positive round an outer corner of the higher ground, negative in an inner one. */
  turn: number;
  /** The way the cliff faces at the bend. */
  out: readonly [number, number];
}

/** A short piece of cliff. The higher ground is on the left of the way along it, the drop on the right. */
export type CliffLine = CliffPoint[];

/** The columns and rows of tiles from `x0, y0` up to, but not with, `x1, y1`. */
export type TileArea = readonly [x0: number, y0: number, x1: number, y1: number];

/** Pixels of ground to a tile. */
export const CLIFF_PIXELS = 16;
const PIXELS_PER_CELL = CLIFF_PIXELS / CELLS_PER_TILE;
/** The blurred value of a cell is high above this, out of 16. */
const HALF = 8;
/** How far each way along the line the way it faces is taken over, in tiles. */
const FACING_REACH = 0.5;
/** How far each way along the line its bend is measured over, in tiles. */
const BEND_REACH = 0.5;
/** A bend of more than this is a corner, in radians. */
const CORNER_BEND = (40 * Math.PI) / 180;
/** How far along the line a corner is felt, and keeps other corners away, in tiles. */
export const CORNER_CALM = 10 / CLIFF_PIXELS;
/** Tiles of line followed beyond an area, so that what is near its edge comes out as on the whole map. */
const AREA_MARGIN = 3;

interface Ground {
  width: number;
  height: number;
  relief: MapRelief;
  levels: readonly number[];
  /** 1 for each tile a ramp or a ladder needs as it is: its cells are not blurred. */
  kept: Uint8Array;
  /** Each level's blurred cells, rows from the south, made when first asked for. */
  fields: Map<number, Uint8Array>;
  /** The level of each cell asked for so far, by `groundCellLevel`, rows from the south; `UNKNOWN` for the others. */
  cells: Int16Array;
  /** The pixel levels of the tiles asked for so far. */
  pixels: Map<number, Uint8Array | null>;
}

type Point = [number, number];

const UNKNOWN = -32768;
const grounds = new WeakMap<readonly number[], Ground>();
/** The ground made last: while a brush draws, the next one differs from it in a few tiles only. */
let latest: Ground | undefined;

function groundOf(width: number, height: number, relief: MapRelief): Ground {
  let ground = grounds.get(relief.levelCells);
  if (ground?.width === width && ground.relief.slopes === relief.slopes && ground.relief.ladders === relief.ladders) return ground;
  const kept = new Uint8Array(width * height);
  for (const tile of accessTiles(relief, width)) kept[tile] = 1;
  // A copy of the fields, so a relief that gets another ramp or ladder list is told apart.
  ground = { width, height, relief: { ...relief }, levels: tileLevels(relief, width), kept, pixels: new Map(), fields: new Map(),
    cells: new Int16Array(width * height * CELLS_PER_TILE ** 2).fill(UNKNOWN) };
  if (latest?.width === width && latest.height === height && latest.relief.slopes === relief.slopes
    && latest.relief.ladders === relief.ladders) takeOver(ground, latest);
  grounds.set(relief.levelCells, ground);
  return (latest = ground);
}

/** Takes what was worked out for ground that differs only in some tiles, but for what lies around those. */
function takeOver(ground: Ground, known: Ground) {
  const { width, height } = ground;
  const changed = changedTiles(known.relief.levelCells, ground.relief.levelCells, width);
  ground.pixels = new Map(known.pixels);
  ground.cells = known.cells.slice();
  for (const [level, field] of known.fields) ground.fields.set(level, field.slice());
  const [wide, high] = [width * CELLS_PER_TILE, height * CELLS_PER_TILE];
  for (const tile of changed) {
    const [column, row] = [tile % width, Math.floor(tile / width)];
    for (let y = Math.max(row - 1, 0); y <= Math.min(row + 1, height - 1); y++)
      for (let x = Math.max(column - 1, 0); x <= Math.min(column + 1, width - 1); x++) ground.pixels.delete(y * width + x);
    // A cell's level and blurred value follow the cells right beside it.
    for (let y = Math.max(row * CELLS_PER_TILE - 1, 0); y <= Math.min((row + 1) * CELLS_PER_TILE, high - 1); y++)
      for (let x = Math.max(column * CELLS_PER_TILE - 1, 0); x <= Math.min((column + 1) * CELLS_PER_TILE, wide - 1); x++)
        ground.cells[y * wide + x] = UNKNOWN;
    for (const [level, field] of ground.fields)
      for (let y = Math.max(row * CELLS_PER_TILE - 1, 0); y <= Math.min((row + 1) * CELLS_PER_TILE, high - 1); y++)
        for (let x = Math.max(column * CELLS_PER_TILE - 1, 0); x <= Math.min((column + 1) * CELLS_PER_TILE, wide - 1); x++)
          field[y * wide + x] = blurredAt(ground, level, x, y);
  }
}

function blurredAt(ground: Ground, level: number, column: number, row: number): number {
  if (ground.kept[tileOfCell(ground, column, row)]) return cellAt(ground, column, row) >= level ? 16 : 0;
  let sum = 0;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) sum += Number(cellAt(ground, column + dx, row + dy) >= level) * (2 - Math.abs(dx)) * (2 - Math.abs(dy));
  return sum;
}

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/** A cell by its column and its row from the south; beyond the map's edge the ground goes on as it is there. */
function cellAt({ width, height, relief }: Ground, column: number, row: number): number {
  const [wide, high] = [width * CELLS_PER_TILE, height * CELLS_PER_TILE];
  return relief.levelCells[(high - 1 - clamp(row, 0, high - 1)) * wide + clamp(column, 0, wide - 1)];
}

function tileOfCell({ width, height }: Ground, column: number, row: number): number {
  const x = Math.floor(clamp(column, 0, width * CELLS_PER_TILE - 1) / CELLS_PER_TILE);
  const y = Math.floor(clamp(row, 0, height * CELLS_PER_TILE - 1) / CELLS_PER_TILE);
  return y * width + x;
}

/** How much of the ground round each cell stands at `level` or higher, out of 16: itself and its neighbours, blurred. */
function field(ground: Ground, level: number): Uint8Array {
  let blurred = ground.fields.get(level);
  if (blurred) return blurred;
  const [wide, high] = [ground.width * CELLS_PER_TILE, ground.height * CELLS_PER_TILE];
  // [1, 2, 1] along the rows, then along the columns.
  const along = new Uint8Array(wide * high);
  for (let row = 0; row < high; row++)
    for (let column = 0; column < wide; column++) {
      const stands = (x: number) => Number(cellAt(ground, x, row) >= level);
      along[row * wide + column] = stands(column - 1) + 2 * stands(column) + stands(column + 1);
    }
  blurred = new Uint8Array(wide * high);
  for (let row = 0; row < high; row++)
    for (let column = 0; column < wide; column++) {
      const at = row * wide + column;
      blurred[at] = ground.kept[tileOfCell(ground, column, row)]
        ? (cellAt(ground, column, row) >= level ? 16 : 0)
        : along[row > 0 ? at - wide : at] + 2 * along[at] + along[row + 1 < high ? at + wide : at];
    }
  ground.fields.set(level, blurred);
  return blurred;
}

/** The blurred value of a cell at a level; beyond the map's edge as at it. */
function coverage(ground: Ground, level: number, column: number, row: number): number {
  const wide = ground.width * CELLS_PER_TILE;
  return field(ground, level)[clamp(row, 0, ground.height * CELLS_PER_TILE - 1) * wide + clamp(column, 0, wide - 1)];
}

// A square lies between four cell centres: square (i, j) reaches from the centre of cell (i, j) to that of the cell
// north-east of it. Its corners run anticlockwise from the south-west, and side k lies between corner k and the next.
const CORNERS: readonly Point[] = [[0, 0], [1, 0], [1, 1], [0, 1]];

/** The segments of a square's line round the corners that are high: from a side to a side, high ground on the left. */
function squareSegments(high: readonly boolean[]): [number, number][] {
  const segments: [number, number][] = [];
  for (let side = 0; side < 4; side++) {
    if (!high[side] || high[(side + 1) % 4]) continue;
    // The first side clockwise from here that goes from low to high: two high corners across a square stay apart.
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

/** Where the line crosses a side, as a share of the way from its first corner; a value of just half counts as low. */
function crossing(a: number, b: number): number {
  const from = a === HALF ? HALF - 0.01 : a;
  const to = b === HALF ? HALF - 0.01 : b;
  return (HALF - from) / (to - from);
}

/** The point on a side of a square, in cells from the centre of cell (0, 0). */
function sidePoint(i: number, j: number, side: number, values: readonly number[]): Point {
  const [[ax, ay], [bx, by]] = [CORNERS[side], CORNERS[(side + 1) % 4]];
  const t = crossing(values[side], values[(side + 1) % 4]);
  return [i + ax + (bx - ax) * t, j + ay + (by - ay) * t];
}

const squareValues = (ground: Ground, level: number, i: number, j: number) =>
  CORNERS.map(([dx, dy]) => coverage(ground, level, i + dx, j + dy));

/** One segment of a level's line: the sides it runs from and to, its ends in tiles, and the squares' cells. */
interface Segment {
  i: number;
  j: number;
  sides: [number, number];
  values: number[];
  /** The ids of the sides' cell edges, shared with the squares beside. */
  from: number;
  to: number;
  a: Point;
  b: Point;
  length: number;
}

/** A level's line over an area, its segments findable by the edges they meet at. */
class Chain {
  readonly segments: Segment[] = [];
  private readonly starts = new Map<number, Segment>();
  private readonly ends = new Map<number, Segment>();
  private readonly bends = new Map<number, number>();
  // Kept, as the two pieces meeting at an edge and their neighbours all ask.
  private readonly facings = new Map<number, [number, number]>();
  private readonly corners = new Map<number, boolean>();

  constructor(ground: Ground, level: number, [x0, y0, x1, y1]: TileArea) {
    const wide = ground.width * CELLS_PER_TILE + 2;
    // The edge above a cell's centre is odd, the one to its east even.
    const edge = (i: number, j: number, side: number) => {
      const [column, row] = [i + Number(side === 1), j + Number(side === 2)];
      return 2 * ((row + 1) * wide + column + 1) + Number(side % 2 === 1);
    };
    const inTiles = ([x, y]: Point): Point => [
      clamp((x + 0.5) / CELLS_PER_TILE, 0, ground.width),
      clamp((y + 0.5) / CELLS_PER_TILE, 0, ground.height),
    ];
    const [left, right] = [Math.max(x0 * CELLS_PER_TILE, 0) - 1, Math.min(x1, ground.width) * CELLS_PER_TILE];
    const [bottom, top] = [Math.max(y0 * CELLS_PER_TILE, 0) - 1, Math.min(y1, ground.height) * CELLS_PER_TILE];
    const columns = right - left + 1;
    const values = new Uint8Array(columns * (top - bottom + 1));
    for (let row = bottom; row <= top; row++)
      for (let column = left; column <= right; column++)
        values[(row - bottom) * columns + column - left] = coverage(ground, level, column, row);
    for (let j = bottom; j < top; j++)
      for (let i = left; i < right; i++) {
        const at = (j - bottom) * columns + i - left;
        const corners = [values[at], values[at + 1], values[at + columns + 1], values[at + columns]];
        const high = corners.map((value) => value > HALF);
        if (high[0] === high[1] && high[1] === high[2] && high[2] === high[3]) continue;
        for (const sides of squareSegments(high)) {
          const [a, b] = sides.map((side) => inTiles(sidePoint(i, j, side, corners)));
          const segment = { i, j, sides, values: corners, from: edge(i, j, sides[0]), to: edge(i, j, sides[1]), a, b,
            length: Math.hypot(b[0] - a[0], b[1] - a[1]) };
          this.segments.push(segment);
          this.starts.set(segment.from, segment);
          this.ends.set(segment.to, segment);
        }
      }
  }

  starting(edge: number) {
    return this.starts.get(edge);
  }

  /** The point `distance` along the line from where a segment starts (back: ends), or as far as the line goes. */
  private walk(edge: number, at: Point, distance: number, back: boolean): Point {
    let [from, left] = [at, distance];
    let segment = (back ? this.ends : this.starts).get(edge);
    while (segment) {
      const to = back ? segment.a : segment.b;
      if (segment.length >= left) {
        const t = segment.length ? left / segment.length : 0;
        return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
      }
      left -= segment.length;
      from = to;
      segment = back ? this.ends.get(segment.from) : this.starts.get(segment.to);
    }
    return from;
  }

  private around(edge: number, at: Point, reach: number): [Point, Point] {
    return [this.walk(edge, at, reach, true), this.walk(edge, at, reach, false)];
  }

  /** The way the cliff faces at a segment's end, to the right of the line. */
  facing(edge: number, at: Point): [number, number] {
    let facing = this.facings.get(edge);
    if (!facing) {
      const [before, after] = this.around(edge, at, FACING_REACH);
      const [dx, dy] = [after[0] - before[0], after[1] - before[1]];
      const length = Math.hypot(dx, dy) || 1;
      this.facings.set(edge, (facing = [dy / length, -dx / length]));
    }
    return facing;
  }

  /** The angle the line turns by at an edge it passes, anticlockwise; 0 where it ends. */
  private bend(edge: number): number {
    let bend = this.bends.get(edge);
    if (bend === undefined) {
      const at = this.starts.get(edge)?.a ?? this.ends.get(edge)!.b;
      const [before, after] = this.around(edge, at, BEND_REACH);
      const [ax, ay, bx, by] = [at[0] - before[0], at[1] - before[1], after[0] - at[0], after[1] - at[1]];
      bend = Math.hypot(ax, ay) < BEND_REACH / 2 || Math.hypot(bx, by) < BEND_REACH / 2
        ? 0 : Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
      this.bends.set(edge, bend);
    }
    return bend;
  }

  /** The edges within `reach` along the line from an edge, itself among them, with how far along each lies. */
  private near(edge: number, reach: number): [edge: number, along: number][] {
    const found: [number, number][] = [[edge, 0]];
    for (const back of [false, true]) {
      let [at, along] = [edge, 0];
      for (;;) {
        const segment = (back ? this.ends : this.starts).get(at);
        if (!segment || (along += segment.length) > reach) break;
        at = back ? segment.from : segment.to;
        found.push([at, back ? -along : along]);
      }
    }
    return found;
  }

  /** Whether the line bends here more sharply than anywhere near: of equal bends, one by where it lies. */
  private isCorner(edge: number): boolean {
    let corner = this.corners.get(edge);
    if (corner === undefined) this.corners.set(edge, (corner = this.sharpest(edge)));
    return corner;
  }

  private sharpest(edge: number): boolean {
    const sharp = Math.abs(this.bend(edge));
    if (sharp < CORNER_BEND) return false;
    return this.near(edge, CORNER_CALM).every(([other]) => {
      const theirs = Math.abs(this.bend(other));
      return other === edge || theirs < sharp - 1e-9 || (theirs < sharp + 1e-9 && other < edge);
    });
  }

  /** The nearest corner to a segment's end, seen from that end. */
  cornerAt(edge: number): CliffCorner | undefined {
    let nearest: [number, number] | undefined;
    for (const [other, along] of this.near(edge, CORNER_CALM))
      if ((!nearest || Math.abs(along) < Math.abs(nearest[1])) && this.isCorner(other)) nearest = [other, along];
    if (!nearest) return undefined;
    const [corner, along] = nearest;
    const at = this.starts.get(corner)?.a ?? this.ends.get(corner)!.b;
    return { along: -along, turn: Math.sin(clamp(this.bend(corner), -Math.PI / 2, Math.PI / 2)), out: this.facing(corner, at) };
  }
}

/** The height of the ground below a level's line where it crosses a side: the next level there, the ground or the sea. */
function lowerAt(ground: Ground, level: number, { i, j, values }: Segment, side: number): number {
  const [from, to] = [side, (side + 1) % 4];
  const t = crossing(values[from], values[to]);
  for (let lower = level - 1; lower > 0; lower--) {
    const value = (corner: number) => coverage(ground, lower, i + CORNERS[corner][0], j + CORNERS[corner][1]);
    if (value(from) + (value(to) - value(from)) * t > HALF + 1e-6) return lower;
  }
  const low = values[from] < values[to] ? from : to;
  return cellAt(ground, i + CORNERS[low][0], j + CORNERS[low][1]) < 0 ? SEA_TOP : 0;
}

/** Whether a higher level's line runs just where this segment does, and draws the whole drop. */
function coveredBy(higher: Chain | undefined, segment: Segment): boolean {
  const other = higher?.starting(segment.from);
  return !!other && other.to === segment.to && other.a[0] === segment.a[0] && other.a[1] === segment.a[1]
    && other.b[0] === segment.b[0] && other.b[1] === segment.b[1];
}

/** The levels above the ground that the cells of an area stand at, lowest first. */
function levelsIn(ground: Ground, [x0, y0, x1, y1]: TileArea): number[] {
  const found = new Set<number>();
  for (let row = y0 * CELLS_PER_TILE - 2; row < y1 * CELLS_PER_TILE + 2; row++)
    for (let column = x0 * CELLS_PER_TILE - 2; column < x1 * CELLS_PER_TILE + 2; column++) {
      const level = cellAt(ground, column, row);
      if (level > 0) found.add(level);
    }
  return [...found].sort((a, b) => a - b);
}

/** The lines through the tiles of `area`, and the sides of its ramps. */
export function cliffLines(width: number, height: number, relief: MapRelief, area: TileArea = [0, 0, width, height]): CliffLine[] {
  const ground = groundOf(width, height, relief);
  const [x0, y0, x1, y1] = area;
  const wider: TileArea = [Math.max(x0 - AREA_MARGIN, 0), Math.max(y0 - AREA_MARGIN, 0),
    Math.min(x1 + AREA_MARGIN, width), Math.min(y1 + AREA_MARGIN, height)];
  const chains = levelsIn(ground, wider).map((level) => ({ level, chain: new Chain(ground, level, wider) }));
  const lines: CliffLine[] = [];
  const onRamp = ({ i, j }: Segment, side: number) => [side, (side + 1) % 4]
    .some((corner) => relief.slopes[tileOfCell(ground, i + CORNERS[corner][0], j + CORNERS[corner][1])] !== 0);
  chains.forEach(({ level, chain }, index) => {
    for (const segment of chain.segments) {
      const { i, j } = segment;
      // The square's middle decides whose area it is, so areas side by side draw each piece once or alike.
      if (i < x0 * CELLS_PER_TILE - 1 || i >= x1 * CELLS_PER_TILE || j < y0 * CELLS_PER_TILE - 1 || j >= y1 * CELLS_PER_TILE) continue;
      if (coveredBy(chains[index + 1]?.chain, segment)) continue;
      const point = (end: 0 | 1): CliffPoint => {
        const [x, north] = end ? segment.b : segment.a;
        const edge = end ? segment.to : segment.from;
        const corner = chain.cornerAt(edge);
        return { x, north, top: level, below: lowerAt(ground, level, segment, segment.sides[end]),
          out: chain.facing(edge, [x, north]), ...(corner && { corner }) };
      };
      // A ramp's mouth stays open; its own sides are drawn below.
      const open = segment.sides.map((side) => onRamp(segment, side));
      if (open[0] && open[1]) continue;
      const line = [point(0), point(1)];
      if (open[0] || open[1]) {
        const [a, b] = line;
        const middle = { ...(open[0] ? b : a), x: (a.x + b.x) / 2, north: (a.north + b.north) / 2 };
        line[open[0] ? 0 : 1] = middle;
      }
      lines.push(line);
    }
  });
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
function rampSides({ width, height, relief, levels }: Ground, [x0, y0, x1, y1]: TileArea): CliffLine[] {
  const { slopes } = relief;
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
 * The level of the ground at each of a tile's pixels, rows from the south, as the cliff lines cut it; null where the
 * whole tile keeps its own level. Ramps keep theirs.
 */
export function groundLevels(width: number, height: number, relief: MapRelief, column: number, row: number): Uint8Array | null {
  const ground = groundOf(width, height, relief);
  const tile = row * width + column;
  let pixels = ground.pixels.get(tile);
  if (pixels === undefined) ground.pixels.set(tile, (pixels = tilePixels(ground, column, row)));
  return pixels;
}

function tilePixels(ground: Ground, column: number, row: number): Uint8Array | null {
  const tile = row * ground.width + column;
  const own = Math.max(ground.levels[tile], 0);
  if (ground.relief.slopes[tile] !== 0) return null;
  const [left, bottom] = [column * CELLS_PER_TILE, row * CELLS_PER_TILE];
  const levels = new Set<number>();
  let even = true;
  // The line in a tile follows the cells up to two beyond it.
  for (let y = bottom - 2; y < bottom + CELLS_PER_TILE + 2; y++)
    for (let x = left - 2; x < left + CELLS_PER_TILE + 2; x++) {
      const level = Math.max(cellAt(ground, x, y), 0);
      even &&= level === own;
      if (level > 0) levels.add(level);
    }
  if (even) return null;

  const pixels = new Uint8Array(CLIFF_PIXELS * CLIFF_PIXELS);
  // A cell's centre in the tile's pixels.
  const centre = (cell: number, start: number) => (cell - start + 0.5) * PIXELS_PER_CELL;
  for (const level of [...levels].sort((a, b) => a - b))
    for (let j = bottom - 1; j < bottom + CELLS_PER_TILE; j++)
      for (let i = left - 1; i < left + CELLS_PER_TILE; i++) {
        const values = squareValues(ground, level, i, j);
        const high = values.map((value) => value > HALF);
        const corner = (k: number): Point => [i + CORNERS[k][0], j + CORNERS[k][1]];
        const cross = (side: number) => sidePoint(i, j, side, values);
        const region: Point[] = [];
        const apart = high[0] === high[2] && high[1] === high[3] && high[0] !== high[1];
        const regions: Point[][] = apart ? [] : [region];
        for (let k = 0; k < 4; k++) {
          if (!high[k]) {
            if (!apart && high[(k + 1) % 4]) region.push(cross(k));
          } else if (apart) regions.push([cross((k + 3) % 4), corner(k), cross(k)]);
          else {
            region.push(corner(k));
            if (!high[(k + 1) % 4]) region.push(cross(k));
          }
        }
        for (const polygon of regions)
          if (polygon.length) fill(pixels, polygon.map(([x, y]) => [centre(x, left), centre(y, bottom)]), level);
      }
  return pixels.every((level) => level === own) ? null : pixels;
}

/** The level of the drawn ground at a point in tiles, ramps apart: its tile's, but where a cliff line cuts it. */
export function groundLevelAt(width: number, height: number, relief: MapRelief, x: number, north: number): number {
  const column = clamp(Math.floor(x), 0, width - 1);
  const row = clamp(Math.floor(north), 0, height - 1);
  const own = tileLevels(relief, width)[row * width + column];
  const pixels = groundLevels(width, height, relief, column, row);
  if (!pixels) return own;
  const px = clamp(Math.floor((x - column) * CLIFF_PIXELS), 0, CLIFF_PIXELS - 1);
  const py = clamp(Math.floor((north - row) * CLIFF_PIXELS), 0, CLIFF_PIXELS - 1);
  const level = pixels[py * CLIFF_PIXELS + px];
  return level === 0 && own < 0 ? own : level;
}

/** The level of the drawn ground at a cell's centre, the cell by its column and its row from the south. */
export function groundCellLevel(width: number, height: number, relief: MapRelief, column: number, row: number): number {
  const ground = groundOf(width, height, relief);
  const at = row * width * CELLS_PER_TILE + column;
  let level = ground.cells[at];
  if (level === UNKNOWN) level = ground.cells[at] = cellLevel(ground, column, row);
  return level;
}

function cellLevel(ground: Ground, column: number, row: number): number {
  const own = cellAt(ground, column, row);
  let [low, high] = [Math.max(own, 0), Math.max(own, 0)];
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const level = Math.max(cellAt(ground, column + dx, row + dy), 0);
      [low, high] = [Math.min(low, level), Math.max(high, level)];
    }
  if (low === high) return own;
  let level = high;
  while (level > low && coverage(ground, level, column, row) <= HALF) level--;
  return level === 0 && own < 0 ? own : level;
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
