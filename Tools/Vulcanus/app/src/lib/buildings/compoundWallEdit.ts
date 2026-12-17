import type { BuildingMassing, CompoundWall } from '../../types/building';
import { compoundWallCells, compoundWallSegments, segmentCells } from './compoundWalls';
import { draggedRectangle } from './grid';

type Cell = { x: number; y: number };

const tileOf = (point: Cell): Cell => ({ x: Math.floor(point.x), y: Math.floor(point.y) });
const same = (a: Cell, b: Cell) => a.x === b.x && a.y === b.y;

/** The wall standing on a tile, the last drawn first. */
export function compoundWallAt(massing: BuildingMassing, point: Cell): CompoundWall | undefined {
  const cell = tileOf(point);
  return [...massing.walls ?? []].reverse().find((wall) => compoundWallCells(wall).some((at) => same(at, cell)));
}

/** The tile a wall's next point goes on: straight on from the last point, along whichever axis the pointer is further. */
export function straightOn(from: Cell, point: Cell): Cell {
  const cell = tileOf(point);
  return Math.abs(cell.x - from.x) >= Math.abs(cell.y - from.y) ? { x: cell.x, y: from.y } : { x: from.x, y: cell.y };
}

/** The points of a wall dragged out between two tiles: a closed yard round the rectangle, or a straight run along one row. */
export function rectangleWall(from: Cell, to: Cell): Pick<CompoundWall, 'points' | 'closed'> {
  const { x, y, width, depth } = draggedRectangle(from, to);
  if (width === 1 || depth === 1) return { points: [{ x, y }, { x: x + width - 1, y: y + depth - 1 }] };
  const [right, bottom] = [x + width - 1, y + depth - 1];
  return { points: [{ x, y }, { x: right, y }, { x: right, y: bottom }, { x, y: bottom }], closed: true };
}

/** The massing with one wall changed. */
export function withWall(massing: BuildingMassing, id: string, change: (wall: CompoundWall) => CompoundWall): BuildingMassing {
  return { ...massing, walls: massing.walls!.map((wall) => wall.id === id ? change(wall) : wall) };
}

/** A wall moved by whole tiles, its gates along with it. */
export function movedWall(wall: CompoundWall, by: Cell): CompoundWall {
  const shift = (at: Cell) => ({ x: at.x + Math.round(by.x), y: at.y + Math.round(by.y) });
  return { ...wall, points: wall.points.map(shift), ...(wall.gates && { gates: wall.gates.map(shift) }) };
}

/**
 * A wall with one point moved to a tile. Its neighbours follow across, so the runs either side stay straight and a
 * rectangular yard stays rectangular. Gates no longer on a straight stretch go.
 */
export function movedWallPoint(wall: CompoundWall, index: number, to: Cell): CompoundWall {
  const { points } = wall;
  const before = points[index];
  const moved = points.map((point) => ({ ...point }));
  moved[index] = { ...to };
  const count = points.length;
  for (const step of [-1, 1]) {
    const neighbour = wall.closed ? (index + step + count) % count : index + step;
    if (neighbour < 0 || neighbour >= count || neighbour === index) continue;
    // The neighbour shares the moved point's row or column; it keeps sharing it.
    if (points[neighbour].y === before.y) moved[neighbour].y = to.y;
    else moved[neighbour].x = to.x;
  }
  return withGatesOnStretches({ ...wall, points: moved });
}

/** The wall with its gates kept only where they still stand on a straight stretch. */
function withGatesOnStretches(wall: CompoundWall): CompoundWall {
  if (!wall.gates) return wall;
  const stretches = straightStretchCells(wall);
  return { ...wall, gates: wall.gates.filter((gate) => stretches.some((cell) => same(cell, gate))) };
}

/** A wall's tiles between its points, where a gate can go. */
function straightStretchCells(wall: CompoundWall): Cell[] {
  return compoundWallSegments(wall).flatMap((segment) => segmentCells(segment).slice(1, -1));
}

/** The index of the wall's point on a tile, if one is. */
export const wallPointAt = (wall: CompoundWall, point: Cell) => wall.points.findIndex((at) => same(at, tileOf(point)));

/**
 * What the Gate tool does on a tile: opens a gate in the wall there, or closes the gate already there. Nothing off a
 * wall's straight stretches.
 */
export function withGateToggled(massing: BuildingMassing, point: Cell): { massing: BuildingMassing; id: string } | undefined {
  const cell = tileOf(point);
  const wall = compoundWallAt(massing, cell);
  if (!wall || !straightStretchCells(wall).some((at) => same(at, cell))) return;
  const gates = wall.gates ?? [];
  const open = gates.some((gate) => same(gate, cell));
  return { id: wall.id, massing: withWall(massing, wall.id, (entry) =>
    ({ ...entry, gates: open ? gates.filter((gate) => !same(gate, cell)) : [...gates, cell] })) };
}
