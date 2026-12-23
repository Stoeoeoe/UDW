import type { MapRelief } from '../types/schema';
import { CELLS_PER_TILE } from './groundWeights';
import type { GameLight } from './gameLight';
import type { RockGround, RockVegetation } from './rockArt';
import { ROCK_GRID, type RockSurface } from './rockMesh';
import { geometryBounds, type BuiltRockPiece } from './rockPieces';
import type { RockType } from './rockTypes';
import { ROCK_TEXELS, ROCK_VALUES } from './standingRocks';

/** A finished rock surface's separate mountains, numbered from 1. */
export interface Mountains {
  surface: RockSurface;
  /** The mountain each of the surface's points is part of; 0 off the rock. */
  at: Int32Array;
  /** The mountain nearest to each point: outlines are drawn a little beside the rock they belong to. */
  nearest: Int32Array;
  /** Each mountain's points; the first entry is empty, as no mountain has number 0. */
  points: number[][];
}

const split = new WeakMap<RockSurface, Mountains>();

/** The surface's mountains, each a patch of rock that touches no other; found once per surface. */
export function mountainsOf(surface: RockSurface): Mountains {
  const known = split.get(surface);
  if (known) return known;
  const { rock, columns } = surface;
  const at = new Int32Array(rock.length);
  const points: number[][] = [[]];
  for (let start = 0; start < rock.length; start++) {
    if (!rock[start] || at[start]) continue;
    const mountain = [start];
    at[start] = points.length;
    for (let next = 0; next < mountain.length; next++)
      eachBeside(mountain[next], columns, rock.length, (beside) => {
        if (!rock[beside] || at[beside]) return;
        at[beside] = points.length;
        mountain.push(beside);
      });
    points.push(mountain);
  }
  const nearest = at.slice();
  const reached = points.flat();
  for (let next = 0; next < reached.length; next++)
    eachBeside(reached[next], columns, rock.length, (beside) => {
      if (nearest[beside]) return;
      nearest[beside] = nearest[reached[next]];
      reached.push(beside);
    });
  const mountains = { surface, at, nearest, points };
  split.set(surface, mountains);
  return mountains;
}

/** Visits the up to eight neighbours of a grid's point, diagonal ones too. */
function eachBeside(index: number, columns: number, count: number, visit: (beside: number) => void) {
  const column = index % columns;
  for (let row = index - column - columns; row <= index - column + columns; row += columns) {
    if (row < 0 || row >= count) continue;
    for (let c = Math.max(0, column - 1); c <= Math.min(columns - 1, column + 1); c++) if (row + c !== index) visit(row + c);
  }
}

/** The mountains a changed relief touches. */
export interface TouchedMountains {
  /** 1 for each cell of the relief, stored from the north-west, whose rock belongs to a touched mountain. */
  cells: Uint8Array;
  /** The numbers of the finished mountains they were. */
  finished: ReadonlySet<number>;
}

/**
 * The mountains that differ between a relief and the one `mountains` was finished from, whole: every cell and finished
 * mountain connected to a changed cell. `ground` and `finishedGround` are the reliefs' ground tops (`groundTexels`).
 */
export function touchedMountains(relief: MapRelief, ground: Float32Array, finishedRelief: MapRelief, finishedGround: Float32Array,
  mountains: Mountains | null, cellsWide: number): TouchedMountains {
  const heights = relief.rockHeights!;
  const before = finishedRelief.rockHeights;
  const cellsHigh = heights.length / cellsWide;
  const pointsPerCell = ROCK_GRID / CELLS_PER_TILE;
  const cells = new Uint8Array(heights.length);
  const finished = new Set<number>();
  const visited = new Uint8Array(heights.length);
  const open: number[] = [];
  const visit = (cell: number) => {
    if (visited[cell]) return;
    visited[cell] = 1;
    open.push(cell);
  };
  for (let cell = 0; cell < heights.length; cell++) {
    const isRock = heights[cell] > ground[cell];
    const wasRock = !!before && before[cell] > finishedGround[cell];
    if (isRock !== wasRock || (isRock && (heights[cell] !== before![cell] || ground[cell] !== finishedGround[cell]
      || relief.rockTypes![cell] !== finishedRelief.rockTypes![cell]))) visit(cell);
  }
  for (let next = 0; next < open.length; next++) {
    const cell = open[next];
    const [cx, cy] = [cell % cellsWide, cellsHigh - 1 - Math.floor(cell / cellsWide)];
    if (heights[cell] > ground[cell]) {
      cells[cell] = 1;
      eachBeside(cell, cellsWide, heights.length, (beside) => {
        if (heights[beside] > ground[beside]) visit(beside);
      });
    }
    if (!mountains) continue;
    const { columns } = mountains.surface;
    for (let y = cy * pointsPerCell; y <= (cy + 1) * pointsPerCell; y++)
      for (let x = cx * pointsPerCell; x <= (cx + 1) * pointsPerCell; x++) {
        const mountain = mountains.at[y * columns + x];
        if (!mountain || finished.has(mountain)) continue;
        finished.add(mountain);
        for (const point of mountains.points[mountain]) {
          const px = Math.min(cellsWide - 1, Math.floor((point % columns) / pointsPerCell));
          const py = Math.min(cellsHigh - 1, Math.floor(Math.floor(point / columns) / pointsPerCell));
          visit((cellsHigh - 1 - py) * cellsWide + px);
        }
      }
  }
  return { cells, finished };
}

/** A mountain's outermost points on the surface's grid. */
export function mountainBox({ surface, points }: Mountains, mountain: number) {
  const box = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
  for (const point of points[mountain]) {
    const column = point % surface.columns;
    const row = (point - column) / surface.columns;
    box.west = Math.min(box.west, column); box.east = Math.max(box.east, column);
    box.south = Math.min(box.south, row); box.north = Math.max(box.north, row);
  }
  return box;
}

/** How many tiles a level of rock can throw a shadow over other rock at most, in any light the bake looks along. */
export function shadowReach({ shadowEast, shadowNorth, shadeEast, shadeNorth }: GameLight) {
  // The bake softens shadows by looking up to a fifth further to the side.
  return 1.2 * Math.max(...[shadowEast, shadowNorth, shadeEast, shadeNorth].map(Math.abs));
}

/** The points round a mountain whose heights slope its faces. */
const SLOPE_POINTS = 4;
/** The cells round a mountain, on the screen, whose standing rocks can reach over it. */
const ROCK_CELLS = 5;
/** How many times half its width a standing rock reaches from its middle at most: the art widens rocks to fill holes. */
const ROCK_REACH = 2.2;
/** How far round a mountain the painted ground can show on it, in tiles. */
const GROUND_AROUND = 2;

/** A mountain, or a rock placed on its own, without what surrounds it. */
export interface RockShape {
  /** Stays the same as long as its own surface and rock types do; empty for number 0, which no mountain has. */
  text: string;
  /** Stays the same as long as the rock drawn on it does, with what reaches over it from beside it. */
  drawn: string;
  /** The rock types it is made of. */
  types: readonly RockType[];
}

const shapes = new WeakMap<RockSurface, RockShape[]>();

/** The shape of each of the surface's mountains; found once per surface. */
export function mountainShapes(surface: RockSurface): RockShape[] {
  const known = shapes.get(surface);
  if (known) return known;
  const mountains = mountainsOf(surface);
  const { columns, rows, heights, rock } = surface;
  const count = surface.types.length;
  const [heightBits, weightBits, wanderBits] = [heights, surface.weights, surface.wander].map((field) => new Uint32Array(field.buffer, field.byteOffset, field.length));
  const found = mountains.points.map((points, mountain): RockShape => {
    if (!points.length) return { text: '', drawn: '', types: [] };
    const box = mountainBox(mountains, mountain);
    const { west, south, east, north } = box;
    const hash = new Hash();
    const [x0, x1] = [Math.max(0, west - SLOPE_POINTS - 1), Math.min(columns - 1, east + SLOPE_POINTS + 1)];
    for (let row = Math.max(0, south - SLOPE_POINTS - 1); row <= Math.min(rows - 1, north + SLOPE_POINTS + 1); row++) {
      const [from, to] = [row * columns + x0, row * columns + x1 + 1];
      for (const field of [heights, surface.faces, surface.above, surface.mountains, surface.standing, surface.broadTop, rock]) hash.add(field, from, to);
    }
    // Its faces end at the points beside it, whose types they show too.
    const own = new Hash();
    const numbers = surface.types.flatMap((_, t) => (points.some((point) => surface.weights[point * count + t] > 0) ? [t] : []));
    const addTypes = (point: number) => {
      for (const t of numbers) {
        own.number(weightBits[point * count + t]);
        own.number(wanderBits[point * count + t]);
      }
    };
    for (const point of points) {
      own.number(point);
      own.number(heightBits[point]);
      addTypes(point);
      eachBeside(point, columns, rock.length, (beside) => {
        if (!rock[beside]) addTypes(beside);
      });
    }
    let [lowest, highest] = [Infinity, -Infinity];
    for (const point of points) {
      const up = heights[point] + Math.floor(point / columns) / ROCK_GRID;
      lowest = Math.min(lowest, up); highest = Math.max(highest, up);
    }
    for (const kinds of numbers.map((t) => surface.rocks[t]))
      for (const { width, height, columns: across, rows: high, firstRow, data } of [kinds.rocks, kinds.rubble, kinds.fill])
        // Counted from the map's corner, as a higher mountain elsewhere gives the grid more rows.
        for (let row = Math.floor(lowest / height) - ROCK_CELLS; row <= Math.ceil(highest / height) + ROCK_CELLS; row++) {
          if (row < firstRow || row >= firstRow + high) continue;
          const first = Math.max(0, Math.floor(west / ROCK_GRID / width) - ROCK_CELLS);
          const last = Math.min(across - 1, Math.ceil(east / ROCK_GRID / width) + ROCK_CELLS);
          for (let column = first; column <= last; column++) {
            const at = ((row - firstRow) * across + column) * ROCK_VALUES;
            const half = data[at + 2] * ROCK_REACH;
            // No rock stands in a cell without a width. The mountain's squares end two texels past its points.
            const beside = Math.max((west / ROCK_GRID) * ROCK_TEXELS - data[at], data[at] - (east / ROCK_GRID) * ROCK_TEXELS) - 2;
            if (!half || beside > half || data[at + 1] + half < lowest * ROCK_TEXELS - 2) continue;
            hash.number(row);
            hash.number(column);
            hash.add(data, at, at + ROCK_VALUES);
          }
        }
    const types = numbers.map((t) => surface.types[t]);
    return { text: `${columns},${rows} ${own.value} ${JSON.stringify([numbers, types])}`, drawn: hash.value, types };
  });
  shapes.set(surface, found);
  return found;
}

/**
 * For each of the surface's mountains, a text that stays the same as long as everything its finished image is made from
 * does: its shape, the rock near enough to shade it, the ground and plants painted round it and the light. The first
 * entry is empty, as no mountain has number 0.
 */
export function mountainKeys(surface: RockSurface, light: GameLight, ground: RockGround | null,
  vegetation: RockVegetation | null = null, pieces: readonly BuiltRockPiece[] = []): string[] {
  const mountains = mountainsOf(surface);
  const reach = shadowReach(light);
  return mountainShapes(surface).map(({ text, drawn }, mountain) => {
    if (!text) return '';
    const box = mountainBox(mountains, mountain);
    const hash = new Hash();
    addShading(hash, box, surface, reach);
    addPainted(hash, box, ground, vegetation);
    return `${text} ${drawn} ${hash.value} ${ground ? 'on ground' : ''} ${JSON.stringify(light)} ${shadingPieces(box, pieces, reach)}`;
  });
}

/** How far round a rock placed on its own the painted rock counts for what grows on it, in tiles. */
const PIECE_AROUND = 7;

/** The shape of a rock placed on its own. */
export function pieceShape({ piece, type }: BuiltRockPiece): RockShape {
  return { text: `placed ${JSON.stringify([piece, type])}`, drawn: '', types: [type] };
}

/** For each rock placed on its own, a text as `mountainKeys` gives for a mountain. */
export function pieceKeys(pieces: readonly BuiltRockPiece[], surface: RockSurface | null, light: GameLight, ground: RockGround | null,
  vegetation: RockVegetation | null): string[] {
  const reach = shadowReach(light);
  return pieces.map((built) => {
    const box = pieceBox(built);
    const hash = new Hash();
    if (surface) {
      const { columns, rows } = surface;
      const around = PIECE_AROUND * ROCK_GRID;
      const [x0, x1] = [Math.max(0, Math.floor(box.west) - around), Math.min(columns - 1, Math.ceil(box.east) + around)];
      if (x0 <= x1)
        for (let row = Math.max(0, Math.floor(box.south) - around); row <= Math.min(rows - 1, Math.ceil(box.north) + around); row++)
          for (const field of [surface.heights, surface.mountains]) hash.add(field, row * columns + x0, row * columns + x1 + 1);
      addShading(hash, box, surface, reach);
    }
    addPainted(hash, box, ground, vegetation);
    return `${pieceShape(built).text} ${hash.value} ${ground ? 'on ground' : ''} ${JSON.stringify(light)} ${shadingPieces(box, pieces, reach)}`;
  });
}

/** The outermost points of a mountain or a rock placed on its own, in points of the surface's grid. */
type Box = ReturnType<typeof mountainBox>;

function pieceBox({ geometry }: BuiltRockPiece): Box {
  const { minX, maxX, minZ, maxZ } = geometryBounds([geometry]);
  return { west: minX * ROCK_GRID, east: maxX * ROCK_GRID, south: -maxZ * ROCK_GRID, north: -minZ * ROCK_GRID };
}

/** Adds the rock that is high enough to throw its shadow as far as the box. */
function addShading(hash: Hash, { west, south, east, north }: Box, { rock, columns, heights }: RockSurface, reach: number) {
  const heightBits = new Uint32Array(heights.buffer, heights.byteOffset, heights.length);
  for (let index = 0; index < rock.length; index++) {
    if (!rock[index]) continue;
    const column = index % columns;
    const row = (index - column) / columns;
    const away = Math.max(west - column, column - east, south - row, row - north) / ROCK_GRID;
    if (away > heights[index] * reach + 1) continue;
    hash.number(index);
    hash.number(heightBits[index]);
  }
}

/** The rocks placed on their own that are high enough to throw their shadow as far as the box, as text. */
function shadingPieces(box: Box, pieces: readonly BuiltRockPiece[], reach: number) {
  return JSON.stringify(pieces.filter((built) => {
    const { west, south, east, north } = pieceBox(built);
    const away = Math.max(box.west - east, west - box.east, box.south - north, south - box.north) / ROCK_GRID;
    return away <= (built.piece.baseY + built.piece.height) * reach + 1;
  }).map(({ piece }) => piece));
}

/** Adds the ground and the plants painted round the box. */
function addPainted(hash: Hash, { west, south, east, north }: Box, ground: RockGround | null, vegetation: RockVegetation | null) {
  const place = (point: number, off: number, perTile: number, most: number) =>
    Math.min(most, Math.max(0, Math.round((point / ROCK_GRID + off) * perTile)));
  if (ground) {
    const { data, width, height } = ground.texture.image as { data: Uint8Array; width: number; height: number };
    const texels = width / ground.width;
    for (let y = place(south, -GROUND_AROUND, texels, height); y < place(north, GROUND_AROUND, texels, height); y++)
      hash.add(data, (y * width + place(west, -GROUND_AROUND, texels, width)) * 4, (y * width + place(east, GROUND_AROUND, texels, width)) * 4);
  }
  if (vegetation) {
    const [wide, high] = [vegetation.width * CELLS_PER_TILE, vegetation.height * CELLS_PER_TILE];
    for (let y = place(south, -GROUND_AROUND, CELLS_PER_TILE, high); y < place(north, GROUND_AROUND, CELLS_PER_TILE, high); y++)
      for (let x = place(west, -GROUND_AROUND, CELLS_PER_TILE, wide); x < place(east, GROUND_AROUND, CELLS_PER_TILE, wide); x++)
        // Stored from the north-west; natural growth is as if nothing was painted.
        if ((vegetation.values[(high - 1 - y) * wide + x] ?? 1) !== 1) {
          hash.number(y * wide + x);
          hash.number(vegetation.values[(high - 1 - y) * wide + x]);
        }
  }
}

/** A short number that differs, for all practical purposes, whenever the values added to it do. */
class Hash {
  private a = 0x811c9dc5;
  private b = 0x9e3779b9;

  get value() {
    return `${this.a >>> 0}.${this.b >>> 0}`;
  }

  number(value: number) {
    this.a = Math.imul(this.a ^ value, 0x01000193);
    this.b = Math.imul(this.b ^ (value >>> 15) ^ value, 0x85ebca6b);
    this.b ^= this.b >>> 13;
  }

  /** Adds a stretch of an array by its bytes: whole numbers of four where it holds such. */
  add(values: Float32Array | Uint8Array, from: number, to: number) {
    const wide = values.BYTES_PER_ELEMENT;
    const [start, bytes] = [values.byteOffset + from * wide, (to - from) * wide];
    if (start % 4 || bytes % 4) for (const byte of new Uint8Array(values.buffer, start, bytes)) this.number(byte);
    else for (const word of new Uint32Array(values.buffer, start, bytes / 4)) this.number(word);
  }
}
