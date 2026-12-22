import * as THREE from 'three';
import type { MapRelief } from '../types/schema';
import { CELLS_PER_TILE } from './groundWeights';
import { ROCK_GRID, type RockSurface } from './rockMesh';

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

/** The finished rock's geometry without some of its mountains. It shares the geometry's attributes: end it with `disposePart`. */
export function withoutMountains(geometry: THREE.BufferGeometry, mountains: Mountains, hidden: ReadonlySet<number>) {
  const { columns, rows } = mountains.surface;
  const positions = geometry.getAttribute('position');
  const kept: number[] = [];
  const corner = (at: number) => geometry.index?.getX(at) ?? at;
  for (let at = 0; at < (geometry.index ?? positions).count; at += 3) {
    const triangle = [corner(at), corner(at + 1), corner(at + 2)];
    const middle = (axis: (index: number) => number) => (axis(triangle[0]) + axis(triangle[1]) + axis(triangle[2])) / 3;
    const column = Math.min(columns - 1, Math.max(0, Math.round(middle((index) => positions.getX(index)) * ROCK_GRID)));
    const row = Math.min(rows - 1, Math.max(0, Math.round(-middle((index) => positions.getZ(index)) * ROCK_GRID)));
    if (!hidden.has(mountains.nearest[row * columns + column])) kept.push(...triangle);
  }
  const part = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes)) part.setAttribute(name, attribute);
  part.setIndex(new THREE.BufferAttribute(Uint32Array.from(kept), 1));
  return part;
}

/** Disposes a geometry of `withoutMountains`, leaving the attributes to the geometry it shares them with. */
export function disposePart(part: THREE.BufferGeometry) {
  for (const name of Object.keys(part.attributes)) part.deleteAttribute(name);
  part.dispose();
}
