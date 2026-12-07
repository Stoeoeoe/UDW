import type { Building, BuildingOpening } from '../../types/building';
import type { ArchitectureKit } from './architectureKit';
import { buildGrid, footprintEdges, innerWallCells, isFloor, isOpenAir, isWall, type Grid } from './grid';
import { findRegions, isRectangle, roomsByRegion } from './rooms';
import { courtyardWallTurn, floorName, floorPlan, wingWindowCell, type FloorPlan } from './plan';
import { architecturePlanProblems } from './architectureKit';
import { stairPlanIssues } from './stairs';
import { exteriorProblems } from './exterior';

const duplicates = (ids: string[]) => [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];

const isCorner = (grid: Grid, x: number, y: number) =>
  grid.footprint ? footprintEdges(grid, x, y).length > 1 :
    (x === 0 || x === grid.width - 1) && (y === 0 || y === grid.depth - 1);

const isOuterWall = (grid: Grid, x: number, y: number) =>
  grid.footprint ? footprintEdges(grid, x, y).length > 0 :
    x === 0 || y === 0 || x === grid.width - 1 || y === grid.depth - 1;

/** A problem with a building, and the cells it concerns on one of its floors (none for the building as a whole). */
export interface PlanIssue {
  message: string;
  /** The floor the cells are on; `null` for the building as a whole. */
  floor: number | null;
  cells: { x: number; y: number }[];
}

type FloorIssue = Omit<PlanIssue, 'floor'>;

/** One floor's problems; only the ground floor has an entrance. */
function floorIssues(building: FloorPlan, ground: boolean): FloorIssue[] {
  const issues: FloorIssue[] = [];
  const add = (message: string, cells: FloorIssue['cells'] = []) => issues.push({ message, cells });
  const { width, depth } = building;
  if (building.footprint && (!building.footprint.length || building.footprint.some((area) =>
    ![area.x, area.y, area.width, area.depth].every(Number.isInteger) || area.x < 0 || area.y < 0 ||
    area.width < 1 || area.depth < 1 || area.x + area.width > width || area.y + area.depth > depth ||
    (area.height !== undefined && (!Number.isFinite(area.height) || area.height <= 0)))))
    add('Draw the footprint inside the plan bounds.');
  if (building.height !== undefined && (!Number.isFinite(building.height) || building.height <= 0))
    add('Floor wall height must be positive.');
  const grid = buildGrid(building);

  for (const run of building.innerWalls) {
    if (run.length < 1) add(`The inner wall at (${run.x}, ${run.y}) has no cells.`);
    else if (
      innerWallCells(run).some(({ x, y }) => x < 0 || y < 0 || x >= width || y >= depth ||
        isOpenAir(grid, x, y) || isOuterWall(grid, x, y))
    )
      add(
        `The inner wall at (${run.x}, ${run.y}) reaches beyond the inside of the building.`,
        innerWallCells(run),
      );
  }

  const regions = findRegions(grid);
  const { regionOf, roomsIn } = roomsByRegion(building, regions);

  for (const id of duplicates(building.rooms.map((room) => room.id)))
    add(`The room ID ${id} is used more than once.`);
  for (const id of duplicates(building.openings.map((opening) => opening.id)))
    add(`The opening ID ${id} is used more than once.`);

  for (const room of building.rooms)
    if (!regionOf.has(room.id)) add(`Room ${room.id} is not on a floor cell.`, [room.at]);
  regions.regions.forEach((region, index) => {
    const where = `The floor area at (${region.left}, ${region.top})`;
    if (!building.footprint && !building.courtyards?.length && !isRectangle(region))
      add(`${where} is not a rectangle.`, region.cells);
    const rooms = roomsIn[index];
    if (rooms.length === 0) add(`${where} has no room.`, region.cells);
    if (rooms.length > 1)
      add(
        `Rooms ${rooms.map((room) => room.id).join(' and ')} share one floor area.`,
        region.cells,
      );
  });

  const cellOwners = new Map<string, BuildingOpening[]>();
  for (const opening of building.openings) {
    const key = `${opening.x},${opening.y}`;
    cellOwners.set(key, [...(cellOwners.get(key) ?? []), opening]);
  }
  for (const owners of cellOwners.values())
    if (owners.length > 1)
      add(`Openings ${owners.map((o) => o.id).join(' and ')} are on the same cell.`, [owners[0]]);

  const south = depth - 1;
  const entrances: BuildingOpening[] = [];
  for (const opening of building.openings) {
    const { x, y } = opening;
    const name = `${opening.kind === 'door' ? 'Door' : 'Window'} ${opening.id}`;
    if (ground && opening.kind === 'window' && wingWindowCell(building, x, y)) continue;
    if (!isWall(grid, x, y)) {
      add(`${name} is not in a wall.`, [opening]);
      continue;
    }
    if (isCorner(grid, x, y)) {
      add(`${name} is on a corner.`, [opening]);
      continue;
    }
    if (opening.kind === 'window') continue;
    if (courtyardWallTurn(building.courtyards, x, y) !== undefined) {
      if (!ground) add(`${name} must lead to the courtyard from the ground floor.`, [opening]);
      continue;
    }
    const southWall = grid.footprint ? footprintEdges(grid, x, y).some(({ side }) => side === 'south') : y === south;
    if (southWall && ground) entrances.push(opening);
    else if (isOuterWall(grid, x, y) && !ground)
      add(`${name} is in an outer wall; only the ground floor has a door to the outside.`, [
        opening,
      ]);
    else if (isOuterWall(grid, x, y) && !southWall)
      add(
        `${name} is in an outer wall other than the south wall; only the entrance leads outside.`,
        [opening],
      );
    else {
      const across = (ax: number, ay: number, bx: number, by: number) =>
        isFloor(grid, ax, ay) &&
        isFloor(grid, bx, by) &&
        regions.regionAt[ay][ax] !== regions.regionAt[by][bx];
      if (!across(x - 1, y, x + 1, y) && !across(x, y - 1, x, y + 1))
        add(`${name} does not lead from one room to another.`, [opening]);
    }
  }
  if (ground && entrances.length === 0)
    add('The building needs an entrance: a door in the south wall.');
  if (entrances.length > 1)
    add(
      `Only one door may be in the south wall; doors ${entrances.map((door) => door.id).join(' and ')} are.`,
      entrances,
    );
  if (building.footprint && ground && entrances.length === 1) {
    const { x, y } = entrances[0];
    const entryRegion = regions.regionAt[y - 1]?.[x] ?? -1;
    if (entryRegion === -1) add('The entrance must lead onto a floor cell.', [entrances[0]]);
    else {
      const connections = new Map<number, number[]>();
      for (const door of building.openings) {
        if (door.kind !== 'door' || isOuterWall(grid, door.x, door.y)) continue;
        const neighbours = [regions.regionAt[door.y - 1]?.[door.x], regions.regionAt[door.y + 1]?.[door.x],
          regions.regionAt[door.y]?.[door.x - 1], regions.regionAt[door.y]?.[door.x + 1]];
        const [a, b] = [...new Set(neighbours.filter((i) => i !== undefined && i >= 0))];
        if (a === undefined || b === undefined) continue;
        connections.set(a, [...(connections.get(a) ?? []), b]);
        connections.set(b, [...(connections.get(b) ?? []), a]);
      }
      const reachable = new Set([entryRegion]);
      for (const region of reachable) for (const other of connections.get(region) ?? []) reachable.add(other);
      roomsIn.forEach((rooms, index) => {
        if (!reachable.has(index) && rooms.length) add(`${rooms[0].name} needs a route from the entrance.`, rooms.map(({ at }) => at));
      });
    }
  }

  return issues;
}

/**
 * What stops a building's plan from being built, each naming what it concerns. With the kit, its pieces and floors
 * are checked too. The rules are those of docs/building-editor.md.
 */
export function validateBuildingPlan(building: Building, kit?: ArchitectureKit): string[] {
  return planIssues(building, kit).map((issue) => issue.message);
}

/** The problems of {@link validateBuildingPlan} with their floors and cells, for outlining them in the plan. */
export function planIssues(building: Building, kit?: ArchitectureKit): PlanIssue[] {
  const issues: PlanIssue[] = [];
  const add = (message: string, floor: number | null = null, cells: PlanIssue['cells'] = []) =>
    issues.push({ message, floor, cells });
  const { width, depth, floors } = building;
  if (width < 3) add('The building must be at least 3 tiles wide.');
  if (depth < 5) add('The building must be at least 5 tiles deep.');
  if (floors.length === 0) add('The building needs a floor.');
  if (width < 3 || depth < 5 || floors.length === 0) return issues;

  floors.forEach((_, index) => {
    const prefix = floors.length > 1 ? `${floorName(index)}: ` : '';
    for (const issue of floorIssues(floorPlan(building, index), index === 0))
      add(prefix + issue.message, index, issue.cells);
  });

  issues.push(...stairPlanIssues(building));

  if (building.chimney && (building.chimney.column < 1 || building.chimney.column > width - 2))
    add('The chimney must stand on a column between the outer walls.');

  if (!building.kit) add('Choose a kit.');
  if (!kit) exteriorProblems(building).forEach((problem) => add(problem));
  if (kit) {
    architecturePlanProblems(building, kit).forEach((problem) => add(problem));
    floors.forEach((floor, index) => {
      for (const room of floor.rooms)
        if (!kit.floors.includes(room.floor))
          add(`Room ${room.id} uses the floor ${room.floor}, which the kit does not have.`, index, [
            room.at,
          ]);
    });
  }
  return issues;
}
