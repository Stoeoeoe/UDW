import type { Building, BuildingFloor, Courtyard } from '../../types/building';

/**
 * One floor's plan with the building's size: what the grid, rooms, validation and edits work on. A floor whose
 * footprint is one rectangle filling the plan has none here: it is a plain rectangular plan, with its outer walls
 * round the edge and courtyards cut into it.
 */
export type FloorPlan = Omit<BuildingFloor, 'footprint'> & Partial<Pick<BuildingFloor, 'footprint'>> &
  Pick<Building, 'courtyards'> & { width: number; depth: number };

/** The size of a building's plan: as far east and south as the footprints of its floors reach. */
export function planSize({ floors }: Pick<Building, 'floors'>) {
  const areas = floors.flatMap(({ footprint }) => footprint);
  return {
    width: Math.max(0, ...areas.map(({ x, width }) => x + width)),
    depth: Math.max(0, ...areas.map(({ y, depth }) => y + depth)),
  };
}

const fillsPlan = (footprint: BuildingFloor['footprint'], { width, depth }: { width: number; depth: number }) =>
  footprint.length === 1 && footprint[0].height === undefined && footprint[0].x === 0 && footprint[0].y === 0 &&
  footprint[0].width === width && footprint[0].depth === depth;

export const floorPlan = (building: Building, floor: number): FloorPlan => {
  const size = planSize(building);
  const { footprint, ...rest } = building.floors[floor];
  return { ...size, ...rest, ...(!fillsPlan(footprint, size) && { footprint }), courtyards: building.courtyards };
};

export function southEntrance(building: Pick<Building, 'floors'>) {
  const { depth } = planSize(building);
  return building.floors[0]?.openings.find((opening) => opening.kind === 'door' && opening.y === depth - 1);
}

export const insideCourtyard = (court: NonNullable<Building['courtyards']>[number], x: number, y: number) =>
  x >= court.x && x < court.x + court.width && y >= court.y && y < court.y + court.depth;

/** Wall cells and the faces looking into the open courtyard. */
export function courtyardWalls({ x, y, width, depth }: Courtyard) {
  return [
    { turn: 0, cell: y - 1, face: y, start: x, end: x + width },
    { turn: 2, cell: y + depth, face: y + depth, start: x, end: x + width },
    { turn: 1, cell: x - 1, face: x, start: y, end: y + depth },
    { turn: -1, cell: x + width, face: x + width, start: y, end: y + depth },
  ];
}

export function courtyardWallTurn(courtyards: Building['courtyards'], x: number, y: number) {
  for (const court of courtyards ?? []) {
    if (x >= court.x && x < court.x + court.width && (y === court.y - 1 || y === court.y + court.depth)) return 0;
    if (y >= court.y && y < court.y + court.depth && (x === court.x - 1 || x === court.x + court.width)) return 1;
  }
}

export function courtyardProblem(building: Pick<FloorPlan, 'width' | 'depth' | 'courtyards'>, court: Courtyard) {
  const { x, y, width, depth } = court;
  if (![x, y, width, depth].every(Number.isInteger) || width < 2 || depth < 2 ||
      x < 3 || y < 3 || x + width > building.width - 3 || y + depth > building.depth - 3)
    return 'Draw at least a 2 × 2 courtyard with three plan tiles around the outside.';
  if (building.courtyards?.some((other) => other !== court &&
      x < other.x + other.width + 3 && x + width + 3 > other.x &&
      y < other.y + other.depth + 3 && y + depth + 3 > other.y))
    return 'Leave three tiles between courtyards for walls and a passage.';
}

/** The building with one floor replaced by an edited plan of it. A plan without a footprint fills its size. */
export function withFloor(building: Building, floor: number, plan: FloorPlan): Building {
  const { innerWalls, rooms, openings, stairsUp, footprint, height, areas, width, depth } = plan;
  const edited: BuildingFloor = { innerWalls, rooms, openings, footprint: footprint ?? [{ x: 0, y: 0, width, depth }] };
  if (stairsUp) edited.stairsUp = stairsUp;
  if (height !== undefined) edited.height = height;
  if (areas?.length) edited.areas = areas;
  return { ...building, floors: building.floors.map((entry, i) => (i === floor ? edited : entry)) };
}

export const floorName = (floor: number) => (floor === 0 ? 'Ground floor' : `Floor ${floor + 1}`);
