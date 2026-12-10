import type { Building } from '../../types/building';
import { buildGrid, isFloor, type Grid } from './grid';
import { floorName, floorPlan } from './plan';

type Cell = { x: number; y: number };

/** The kit stair rises north from its authored start over two cells. */
export function stairFlight(start: Cell) {
  return { run: [start, { x: start.x, y: start.y - 1 }] };
}

/**
 * Where the stairs arrive upstairs: the floor cell north of the top step, or, for stairs flush against a wall, the
 * one west or east of it, with the way the arrival faces. Undefined when none of them is floor.
 */
export function stairLanding(upper: Grid, start: Cell) {
  const top = stairFlight(start).run[1];
  for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0]] as const) {
    const cell = { x: top.x + dx, y: top.y + dy };
    if (isFloor(upper, cell.x, cell.y)) return { cell, facing: [dx, dy] as [number, number] };
  }
  return undefined;
}

export function blockedStairCells(lower: Grid, upper: Grid, start: Cell, incoming?: Cell) {
  const { run } = stairFlight(start);
  const shaft = incoming ? stairFlight(incoming).run : [];
  const top = run[1];
  return {
    lower: run.filter(
      ({ x, y }) => !isFloor(lower, x, y) || shaft.some((cell) => cell.x === x && cell.y === y),
    ),
    upper: [
      ...run.filter(({ x, y }) => !isFloor(upper, x, y)),
      ...stairLanding(upper, start) ? [] : [{ x: top.x, y: top.y - 1 }],
    ],
  };
}

export function stairPlanIssues(building: Building, requireConnections = true) {
  const grids = building.floors.map((_, index) => buildGrid(floorPlan(building, index)));
  const issues: { message: string; floor: number; cells: Cell[] }[] = [];
  building.floors.forEach(({ stairsUp }, index) => {
    const top = index === grids.length - 1;
    const level = floorName(index);
    if (top && stairsUp)
      issues.push({
        message: `${level} is the top floor; its stairs lead nowhere.`,
        floor: index,
        cells: [stairsUp],
      });
    if (requireConnections && !top && !stairsUp)
      issues.push({
        message: `${level} needs stairs up to ${floorName(index + 1).toLowerCase()}.`,
        floor: index,
        cells: [],
      });
    if (top || !stairsUp) return;

    const blocked = blockedStairCells(
      grids[index],
      grids[index + 1],
      stairsUp,
      building.floors[index - 1]?.stairsUp,
    );
    if (blocked.lower.length)
      issues.push({
        message: `${level}: the stairs need two clear floor cells running north.`,
        floor: index,
        cells: blocked.lower,
      });
    if (blocked.upper.length)
      issues.push({
        message: `${floorName(index + 1)}: keep the stair opening clear, with a floor cell north, west or east of its top.`,
        floor: index + 1,
        cells: blocked.upper,
      });
  });
  return issues;
}
