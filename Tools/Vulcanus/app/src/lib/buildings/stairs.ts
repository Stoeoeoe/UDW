import type { Building } from '../../types/building';
import { buildGrid, isFloor, type Grid } from './grid';
import { floorName, floorPlan } from './plan';

type Cell = { x: number; y: number };

/** The kit stair rises north from its authored start. The third cell stays solid as a landing. */
export function stairFlight(start: Cell) {
  return {
    run: [start, { x: start.x, y: start.y - 1 }],
    landing: { x: start.x, y: start.y - 2 },
  };
}

export function blockedStairCells(lower: Grid, upper: Grid, start: Cell, incoming?: Cell) {
  const { run, landing } = stairFlight(start);
  const shaft = incoming ? stairFlight(incoming).run : [];
  return {
    lower: run.filter(
      ({ x, y }) => !isFloor(lower, x, y) || shaft.some((cell) => cell.x === x && cell.y === y),
    ),
    upper: [...run, landing].filter(({ x, y }) => !isFloor(upper, x, y)),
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
        message: `${floorName(index + 1)}: keep the stair opening and its north landing clear.`,
        floor: index + 1,
        cells: blocked.upper,
      });
  });
  return issues;
}
