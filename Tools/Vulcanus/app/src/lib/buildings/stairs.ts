import type { Building } from '../../types/building';
import { buildGrid, isFloor, type Grid } from './grid';
import { floorName, floorPlan } from './plan';

type Cell = { x: number; y: number };

/**
 * The cells the stairs cover on the floor they start on: their authored start, where they are walked onto, and every
 * floor cell north of it up to the wall they climb. The flight rises a whole storey over them, so the cells past the
 * start are out of reach.
 */
export function stairFlight(lower: Grid, start: Cell) {
  const run = [start];
  while (isFloor(lower, start.x, run.at(-1)!.y) && isFloor(lower, start.x, run.at(-1)!.y - 1))
    run.push({ x: start.x, y: run.at(-1)!.y - 1 });
  return { run };
}

/**
 * Where the stairs arrive upstairs: the floor cell north of the top of their `run`, or the one west or east of it,
 * with the way the arrival faces. Undefined when none of them is floor.
 */
export function stairLanding(upper: Grid, run: Cell[]) {
  const top = run.at(-1)!;
  for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0]] as const) {
    const cell = { x: top.x + dx, y: top.y + dy };
    if (isFloor(upper, cell.x, cell.y)) return { cell, facing: [dx, dy] as [number, number] };
  }
  return undefined;
}

/** The cells that keep the stairs from `start` from being built, below and upstairs; `shaft` is the flight up into `lower`. */
export function blockedStairCells(lower: Grid, upper: Grid, start: Cell, shaft: Cell[] = []) {
  const { run } = stairFlight(lower, start);
  const top = run.at(-1)!;
  return {
    // The flight and the cell south of its start, where it is stepped onto and arrived at from upstairs.
    lower: [...run, { x: start.x, y: start.y + 1 }].filter(
      ({ x, y }) => !isFloor(lower, x, y) || shaft.some((cell) => cell.x === x && cell.y === y),
    ),
    upper: [
      ...run.filter(({ x, y }) => !isFloor(upper, x, y)),
      ...stairLanding(upper, run) ? [] : [{ x: top.x, y: top.y - 1 }],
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
      index > 0 && building.floors[index - 1].stairsUp
        ? stairFlight(grids[index - 1], building.floors[index - 1].stairsUp!).run : [],
    );
    if (blocked.lower.length)
      issues.push({
        message: `${level}: the stairs need clear floor cells, with floor south of their start.`,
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
