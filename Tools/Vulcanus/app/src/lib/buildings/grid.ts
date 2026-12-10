import type { BuildingArea } from '../../types/building';
import { courtyardWallTurn, insideCourtyard, type FloorPlan } from './plan';

/** The building's footprint, cell by cell: the outer border and inner walls are wall, the rest floor. */
export interface Grid {
  width: number;
  depth: number;
  /** `wall[y][x]` */
  wall: boolean[][];
  courtyards?: FloorPlan['courtyards'];
  footprint?: FloorPlan['footprint'];
}

export const insideArea = (area: BuildingArea, x: number, y: number) =>
  x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.depth;

/** The inclusive cells spanned by a drag in plan coordinates. */
export function draggedRectangle(from: { x: number; y: number }, to: { x: number; y: number }): BuildingArea {
  const [ax, bx, ay, by] = [from.x, to.x, from.y, to.y].map(Math.floor);
  return { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(ax - bx) + 1, depth: Math.abs(ay - by) + 1 };
}

export function subtractArea<T extends BuildingArea>(area: T, cut: BuildingArea): T[] {
  const right = area.x + area.width;
  const bottom = area.y + area.depth;
  const left = Math.max(area.x, cut.x);
  const top = Math.max(area.y, cut.y);
  const cutRight = Math.min(right, cut.x + cut.width);
  const cutBottom = Math.min(bottom, cut.y + cut.depth);
  if (cutRight <= left || cutBottom <= top) return [area];
  return [
    { ...area, depth: top - area.y },
    { ...area, y: cutBottom, depth: bottom - cutBottom },
    { ...area, y: top, width: left - area.x, depth: cutBottom - top },
    { ...area, x: cutRight, y: top, width: right - cutRight, depth: cutBottom - top },
  ].filter(({ width, depth }) => width > 0 && depth > 0);
}

export const outsideFootprint = ({ footprint }: Pick<Grid, 'footprint'>, x: number, y: number) =>
  !!footprint && !footprint.some((area) => insideArea(area, x, y));

export const footprintHeight = (footprint: NonNullable<Grid['footprint']>, x: number, y: number, defaultHeight: number) =>
  footprint.reduce((height, area) => insideArea(area, x, y) ? Math.max(height, area.height ?? defaultHeight) : height, 0);

export const wallDirections = [
  { side: 'south', dx: 0, dy: 1, turn: 0 }, { side: 'north', dx: 0, dy: -1, turn: 2 },
  { side: 'east', dx: 1, dy: 0, turn: 1 }, { side: 'west', dx: -1, dy: 0, turn: -1 },
] as const;

export function footprintEdges(grid: Pick<Grid, 'footprint'>, x: number, y: number) {
  return wallDirections.filter(({ dx, dy }) => outsideFootprint(grid, x + dx, y + dy));
}

/** The cells of an inner wall run, in order. */
export function innerWallCells(wall: FloorPlan['innerWalls'][number]): { x: number; y: number }[] {
  return Array.from({ length: wall.length }, (_, i) =>
    wall.direction === 'east' ? { x: wall.x + i, y: wall.y } : { x: wall.x, y: wall.y + i },
  );
}

export function buildGrid(building: FloorPlan): Grid {
  const { width, depth } = building;
  const wall = Array.from({ length: depth }, (_, y) =>
    Array.from(
      { length: width },
      (_, x) => building.footprint ? footprintEdges(building, x, y).length > 0 :
        x === 0 || y === 0 || x === width - 1 || y === depth - 1 ||
        courtyardWallTurn(building.courtyards, x, y) !== undefined,
    ),
  );
  // Cells outside the footprint are left to validation to report.
  for (const run of building.innerWalls)
    for (const { x, y } of innerWallCells(run))
      if (x >= 0 && y >= 0 && x < width && y < depth) wall[y][x] = true;
  return { width, depth, wall, courtyards: building.courtyards, footprint: building.footprint };
}

export const isInside = (grid: Grid, x: number, y: number) =>
  x >= 0 && y >= 0 && x < grid.width && y < grid.depth;

export const isOpenAir = (grid: Grid, x: number, y: number) =>
  outsideFootprint(grid, x, y) || grid.courtyards?.some((court) => insideCourtyard(court, x, y)) === true;

export const isWall = (grid: Grid, x: number, y: number) =>
  isInside(grid, x, y) && grid.wall[y][x] && !isOpenAir(grid, x, y);

export const isFloor = (grid: Grid, x: number, y: number) =>
  isInside(grid, x, y) && !grid.wall[y][x] && !isOpenAir(grid, x, y);

/** Which neighbours of a wall cell are wall too: north 1, east 2, south 4, west 8. */
export function wallNeighbourMask(grid: Grid, x: number, y: number): number {
  return (
    (isWall(grid, x, y - 1) ? 1 : 0) |
    (isWall(grid, x + 1, y) ? 2 : 0) |
    (isWall(grid, x, y + 1) ? 4 : 0) |
    (isWall(grid, x - 1, y) ? 8 : 0)
  );
}
