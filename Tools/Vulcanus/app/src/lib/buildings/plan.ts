import type { Building, BuildingFloor, Courtyard } from '../../types/building';

/** One floor's plan with the building's size: what the grid, rooms, validation and edits work on. */
export type FloorPlan = BuildingFloor & Pick<Building, 'width' | 'depth' | 'wing' | 'courtyards'>;

export const floorPlan = (building: Building, floor: number): FloorPlan => ({
  width: building.width,
  depth: building.depth,
  ...building.floors[floor],
  wing: floor === 0 ? building.wing : undefined,
  courtyards: building.courtyards,
});

export function wingWindowCell({ width, wing }: Pick<FloorPlan, 'width' | 'wing'>, x: number, y: number) {
  return !!wing && y === wing.offset + wing.span - 1 && x >= width && x < width + wing.projection - 1;
}

export function southEntrance(building: Pick<Building, 'floors' | 'depth'>) {
  return building.floors[0]?.openings.find((opening) => opening.kind === 'door' && opening.y === building.depth - 1);
}

export function towerStart(building: Building) {
  const entrance = southEntrance(building);
  return entrance && building.tower ? entrance.x - Math.floor(building.tower.width / 2) : undefined;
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

export function courtyardProblem(building: Pick<Building, 'width' | 'depth' | 'roof' | 'courtyards'>, court: Courtyard) {
  if (building.roof.kind !== 'flat') return 'Courtyards need a flat roof.';
  const { x, y, width, depth } = court;
  if (![x, y, width, depth].every(Number.isInteger) || width < 2 || depth < 2 ||
      x < 3 || y < 3 || x + width > building.width - 3 || y + depth > building.depth - 3)
    return 'Draw at least a 2 × 2 courtyard with three plan tiles around the outside.';
  if (building.courtyards?.some((other) => other !== court &&
      x < other.x + other.width + 3 && x + width + 3 > other.x &&
      y < other.y + other.depth + 3 && y + depth + 3 > other.y))
    return 'Leave three tiles between courtyards for walls and a passage.';
}

/** The building with one floor replaced by an edited plan of it. */
export function withFloor(building: Building, floor: number, plan: FloorPlan): Building {
  const { innerWalls, rooms, openings, stairsUp, footprint, height } = plan;
  const edited: BuildingFloor = { innerWalls, rooms, openings };
  if (stairsUp) edited.stairsUp = stairsUp;
  if (footprint) edited.footprint = footprint;
  if (height !== undefined) edited.height = height;
  return { ...building, floors: building.floors.map((entry, i) => (i === floor ? edited : entry)) };
}

export const floorName = (floor: number) => (floor === 0 ? 'Ground floor' : `Floor ${floor + 1}`);
