import type {
  Building,
  BuildingInnerWall,
  BuildingOpening,
  BuildingRoom,
  WindowSize,
} from '../../types/building';
import { buildGrid, footprintEdges, innerWallCells, isFloor, isOpenAir, isWall } from './grid';
import { exteriorProblems, exteriorTiles } from './exterior';
import type { ArchitectureKit } from './architectureKit';
import { findRegions } from './rooms';
import { courtyardWallTurn, floorPlan, planSize, withFloor, type FloorPlan } from './plan';

type Cell = { x: number; y: number };

const nextId = (taken: readonly { id: string }[], base: string) => {
  let index = 1;
  while (taken.some((entry) => entry.id === `${base}-${index}`)) index++;
  return `${base}-${index}`;
};

/**
 * The straight line of inside cells from `start` towards `end`: along whichever axis the drag moved further, clipped
 * to the inside of the outer walls.
 */
export function wallLine(building: FloorPlan, start: Cell, end: Cell): Cell[] {
  const grid = buildGrid(building);
  const horizontal = Math.abs(end.x - start.x) >= Math.abs(end.y - start.y);
  const from = horizontal ? Math.min(start.x, end.x) : Math.min(start.y, end.y);
  const to = horizontal ? Math.max(start.x, end.x) : Math.max(start.y, end.y);
  const cells: Cell[] = [];
  for (let i = from; i <= to; i++) {
    const cell = horizontal ? { x: i, y: start.y } : { x: start.x, y: i };
    const inside = building.footprint ? footprintEdges(grid, cell.x, cell.y).length === 0 :
      cell.x >= 1 && cell.y >= 1 && cell.x <= building.width - 2 && cell.y <= building.depth - 2;
    if (inside && !isOpenAir(grid, cell.x, cell.y))
      cells.push(cell);
  }
  return cells;
}

/** A run of consecutive cells along one axis as an inner wall; a single cell keeps the given direction. */
const asRun = (
  cells: Cell[],
  direction: BuildingInnerWall['direction'] = 'east',
): BuildingInnerWall => ({
  x: cells[0].x,
  y: cells[0].y,
  direction: cells.length > 1 ? (cells[1].y > cells[0].y ? 'south' : 'east') : direction,
  length: cells.length,
});

/**
 * Keeps the rest of the plan in step with its walls: openings whose cell is no longer wall go; a room whose cell became
 * wall moves to a neighbouring floor cell; a floor area keeps its first room only; an area without a room gets one.
 */
export function reconcile(building: FloorPlan, defaultFloor: string): FloorPlan {
  const grid = buildGrid(building);
  const openings = building.openings.filter((opening) => isWall(grid, opening.x, opening.y));
  const moved = building.rooms.flatMap((room) => {
    if (isFloor(grid, room.at.x, room.at.y)) return [room];
    const next = [
      { x: room.at.x, y: room.at.y - 1 },
      { x: room.at.x + 1, y: room.at.y },
      { x: room.at.x, y: room.at.y + 1 },
      { x: room.at.x - 1, y: room.at.y },
    ].find((cell) => isFloor(grid, cell.x, cell.y));
    return next ? [{ ...room, at: next }] : [];
  });
  const { regions, regionAt } = findRegions(grid);
  const claimed = new Set<number>();
  const rooms: BuildingRoom[] = [];
  for (const room of moved) {
    const region = regionAt[room.at.y][room.at.x];
    if (claimed.has(region)) continue;
    claimed.add(region);
    rooms.push(room);
  }
  regions.forEach((region, index) => {
    if (claimed.has(index)) return;
    const id = nextId(rooms, 'room');
    rooms.push({
      id,
      at: { x: region.left, y: region.top },
      name: `Room ${id.slice('room-'.length)}`,
      floor: defaultFloor,
    });
  });
  return { ...building, openings, rooms };
}

/** Adds a wall along the cells (consecutive, along one axis). */
export function addWall(building: FloorPlan, cells: Cell[], defaultFloor: string): FloorPlan {
  if (!cells.length) return building;
  const runs = [[cells[0]]];
  for (const cell of cells.slice(1)) {
    const last = runs[runs.length - 1];
    const previous = last[last.length - 1];
    if (Math.abs(cell.x - previous.x) + Math.abs(cell.y - previous.y) === 1) last.push(cell);
    else runs.push([cell]);
  }
  return reconcile(
    { ...building, innerWalls: [...building.innerWalls, ...runs.map((run) => asRun(run))] },
    defaultFloor,
  );
}

/** Removes inner wall from the cells, splitting the runs they cut. Outer walls stay. */
export function eraseWall(building: FloorPlan, cells: Cell[], defaultFloor: string): FloorPlan {
  const erased = new Set(cells.map(({ x, y }) => `${x},${y}`));
  const innerWalls = building.innerWalls.flatMap((run) => {
    const pieces: Cell[][] = [[]];
    for (const cell of innerWallCells(run)) {
      if (erased.has(`${cell.x},${cell.y}`)) pieces.push([]);
      else pieces[pieces.length - 1].push(cell);
    }
    return pieces.filter((piece) => piece.length).map((piece) => asRun(piece, run.direction));
  });
  return reconcile({ ...building, innerWalls }, defaultFloor);
}

/** Why an opening of this kind cannot go on the cell, or null if it can. */
export function openingRefusal(
  building: FloorPlan,
  kind: BuildingOpening['kind'],
  x: number,
  y: number,
  ground: boolean,
): string | null {
  const grid = buildGrid(building);
  const south = building.depth - 1;
  const edges = footprintEdges(grid, x, y);
  const outer = grid.footprint ? edges.length > 0 : x === 0 || y === 0 || x === building.width - 1 || y === south;
  if (!isWall(grid, x, y)) return `${kind === 'door' ? 'Doors' : 'Windows'} go in a wall.`;
  if (grid.footprint ? edges.length > 1 : (x === 0 || x === building.width - 1) && (y === 0 || y === south))
    return 'Not on a corner.';
  if (building.openings.some((opening) => opening.x === x && opening.y === y))
    return 'There is already an opening here.';
  if (courtyardWallTurn(building.courtyards, x, y) !== undefined)
    return kind === 'door' && !ground ? 'Courtyard doors belong on the ground floor.' : null;
  if (kind === 'window' && !outer) return 'Windows go in an exterior wall.';
  if (kind === 'door' && outer && !ground)
    return 'Only the ground floor has a door to the outside.';
  if (kind === 'door' && outer && (grid.footprint ? edges[0].side !== 'south' : y !== south))
    return 'Only the south wall has a door to the outside.';
  return null;
}

/** Adds an opening; the ground floor's first door in the south wall is the entrance. */
export function addOpening(
  building: FloorPlan,
  kind: BuildingOpening['kind'],
  x: number,
  y: number,
  size: WindowSize = 'medium',
): FloorPlan {
  const entrance =
    kind === 'door' &&
    (building.footprint ? footprintEdges(building, x, y).some(({ side }) => side === 'south') : y === building.depth - 1) &&
    !building.openings.some((opening) => opening.id === 'entrance');
  const id = entrance ? 'entrance' : nextId(building.openings, kind);
  const opening: BuildingOpening =
    kind === 'window' ? { id, kind, size, x, y } : { id, kind, x, y };
  return { ...building, openings: [...building.openings, opening] };
}

/** One floor at a new size, and what that removes; see {@link resize}. */
function resizeFloor(
  building: FloorPlan,
  width: number,
  depth: number,
  defaultFloor: string,
): { building: FloorPlan; removed: string[] } {
  const removed: string[] = [];
  const oldSouth = building.depth - 1;
  const inside = (cell: Cell) =>
    cell.x >= 1 && cell.y >= 1 && cell.x <= width - 2 && cell.y <= depth - 2;
  const innerWalls = building.innerWalls.flatMap((run) => {
    const pieces: Cell[][] = [[]];
    for (const cell of innerWallCells(run)) {
      if (inside(cell)) pieces[pieces.length - 1].push(cell);
      else pieces.push([]);
    }
    const kept = pieces.filter((piece) => piece.length);
    if (kept.reduce((sum, piece) => sum + piece.length, 0) < run.length)
      removed.push(`part of the inner wall at (${run.x}, ${run.y})`);
    return kept.map((piece) => asRun(piece, run.direction));
  });
  const openings = building.openings.flatMap((opening) => {
    if (courtyardWallTurn(building.courtyards, opening.x, opening.y) !== undefined)
      return [opening];
    const moved = opening.y === oldSouth ? { ...opening, y: depth - 1 } : opening;
    const fits = moved.y === depth - 1 ? moved.x >= 1 && moved.x <= width - 2 : inside(moved);
    if (!fits) removed.push(`${opening.kind} ${opening.id}`);
    return fits ? [moved] : [];
  });
  let stairsUp = building.stairsUp;
  if (stairsUp && !inside(stairsUp)) {
    removed.push('the stairs');
    stairsUp = undefined;
  }
  const resized = reconcile(
    { ...building, width, depth, innerWalls, openings, stairsUp },
    defaultFloor,
  );
  for (const room of building.rooms)
    if (!resized.rooms.some((kept) => kept.id === room.id)) removed.push(`room ${room.id}`);
  return { building: resized, removed };
}

/**
 * A building without massing at a new size, and what that removes on any floor. Openings in the south wall move with it; inner walls
 * are cut to the new inside; stairs outside it go.
 */
export function resize(
  building: Building,
  width: number,
  depth: number,
  defaultFloor: string,
): { building: Building; removed: string[] } {
  const removed: string[] = [];
  let resized = building;
  building.floors.forEach((_, index) => {
    const floor = resizeFloor(floorPlan(building, index), width, depth, defaultFloor);
    const where =
      building.floors.length > 1
        ? ` on ${index === 0 ? 'the ground floor' : `floor ${index + 1}`}`
        : '';
    removed.push(...floor.removed.map((entry) => entry + where));
    resized = withFloor(resized, index, floor.building);
  });
  return { building: resized, removed };
}

/**
 * The building with its plan moved to start at the origin, with everything on it: footprints, rooms, walls, openings,
 * stairs and courtyards. The plan's size follows the footprints by itself.
 */
export function planAtOrigin(building: Building): Building {
  const areas = building.floors.flatMap(({ footprint }) => footprint);
  if (!areas.length) return building;
  const left = Math.min(...areas.map(({ x }) => x));
  const top = Math.min(...areas.map(({ y }) => y));
  if (!left && !top) return building;
  const cell = <T extends Cell>(at: T): T => ({ ...at, x: at.x - left, y: at.y - top });
  return {
    ...building,
    floors: building.floors.map((floor) => ({
      ...floor,
      innerWalls: floor.innerWalls.map(cell),
      rooms: floor.rooms.map((room) => ({ ...room, at: cell(room.at) })),
      openings: floor.openings.map(cell),
      ...(floor.stairsUp && { stairsUp: cell(floor.stairsUp) }),
      footprint: floor.footprint.map(cell),
      ...(floor.areas && { areas: floor.areas.map(cell) }),
    })),
    ...(building.courtyards && { courtyards: building.courtyards.map(cell) }),
  };
}

const TURNED_SIDE = { north: 'east', east: 'south', south: 'west', west: 'north' } as const;

/** The building turned a quarter clockwise, its entrance still on the west side it turned to. */
function turnedPlan(building: Building): Building {
  const { depth } = planSize(building);
  const cell = <T extends Cell>(at: T): T => ({ ...at, x: depth - 1 - at.y, y: at.x });
  const area = <T extends { x: number; y: number; width: number; depth: number }>(box: T): T =>
    ({ ...box, x: depth - box.y - box.depth, y: box.x, width: box.depth, depth: box.width });
  // Turned, an east or west wall's southward half step points west, so the window's tile is the one to its west.
  const face = <T extends Cell & { side: keyof typeof TURNED_SIDE; halfStep?: boolean }>(at: T): T => {
    const turned = { ...cell(at), side: TURNED_SIDE[at.side] };
    return at.halfStep && (at.side === 'east' || at.side === 'west') ? { ...turned, x: turned.x - 1 } : turned;
  };
  const massing = building.massing;
  return {
    ...building,
    floors: building.floors.map((floor) => ({
      ...floor,
      innerWalls: floor.innerWalls.map((wall): BuildingInnerWall => wall.direction === 'east'
        ? { ...wall, x: depth - 1 - wall.y, y: wall.x, direction: 'south' }
        : { ...wall, x: depth - wall.y - wall.length, y: wall.x, direction: 'east' }),
      rooms: floor.rooms.map((room) => ({ ...room, at: cell(room.at) })),
      openings: floor.openings.map(cell),
      footprint: floor.footprint.map(area),
      ...(floor.areas && { areas: floor.areas.map(area) }),
    })),
    ...(massing && {
      massing: {
        ...massing,
        blocks: massing.blocks.map((block) => ({
          ...area(block),
          widthRange: undefined,
          feature: undefined,
          roof: block.roof.kind === 'gable' ? { ...block.roof, ridge: block.roof.ridge === 'x' ? 'y' : 'x' }
            : block.roof.kind === 'shed' ? { ...block.roof, side: TURNED_SIDE[block.roof.side] } : block.roof,
        })),
        ...(massing.holes && { holes: massing.holes.map(area) }),
        ...(massing.walls && { walls: massing.walls.map((wall) => ({ ...wall, points: wall.points.map(cell),
          ...(wall.gates && { gates: wall.gates.map(cell) }) })) }),
        entrance: face(massing.entrance),
        ...(massing.doors && { doors: massing.doors.map(face) }),
        ...(massing.windows && { windows: massing.windows.map((window) => ({ ...face(window), feature: undefined })) }),
        // A turned module no longer matches its kit's definition, so its features become plain blocks and windows.
        features: undefined,
      },
    }),
    ...(building.courtyards && { courtyards: building.courtyards.map(area) }),
  };
}

/** Nearest the middle first, then furthest south. */
const byMiddle = (middle: number) => (a: Cell, b: Cell) =>
  Math.abs(a.x - middle) - Math.abs(b.x - middle) || b.y - a.y;

/** The building with its entrance door moved to the south outer wall cell nearest the middle, if there is one. */
function withSouthDoor(building: Building, id: string): Building | undefined {
  const plan = floorPlan(building, 0);
  const others = { ...plan, openings: plan.openings.filter((opening) => opening.id !== id) };
  const grid = buildGrid(others);
  const cells: Cell[] = [];
  for (let y = 1; y < plan.depth; y++)
    for (let x = 1; x < plan.width - 1; x++) {
      const south = grid.footprint ? footprintEdges(grid, x, y).some(({ side }) => side === 'south') : y === plan.depth - 1;
      if (south && isFloor(grid, x, y - 1) && !openingRefusal(others, 'door', x, y, true)) cells.push({ x, y });
    }
  const [at] = cells.sort(byMiddle((plan.width - 1) / 2));
  if (!at) return undefined;
  const door = plan.openings.find((opening) => opening.id === id)!;
  return withFloor(building, 0, { ...plan, openings: plan.openings.map((opening) => opening === door ? { ...door, ...at } : opening) });
}

/**
 * The building with its entrance on a south face that opens onto the ground: the front-most nearest the middle that
 * the exterior accepts, or the first of them when none does, for the user to move.
 */
function withSouthEntrance(building: Building, kit?: ArchitectureKit): Building | undefined {
  const massing = building.massing!;
  const inBlock = (x: number, y: number) => massing.blocks.some((block) =>
    x >= block.x && x < block.x + block.width && y >= block.y && y < block.y + block.depth);
  const others = [...(massing.doors ?? []), ...(massing.windows ?? [])];
  const faces = exteriorTiles(massing).filter(({ x, y }) => !inBlock(x, y + 1) &&
    !others.some((opening) => opening.x === x && opening.y === y && opening.side === 'south'));
  const left = Math.min(...massing.blocks.map(({ x }) => x));
  const right = Math.max(...massing.blocks.map(({ x, width }) => x + width));
  const candidates = faces.sort(byMiddle((left + right - 1) / 2)).map(({ x, y }): Building =>
    ({ ...building, massing: { ...massing, entrance: { ...massing.entrance, x, y, side: 'south' } } }));
  return candidates.find((candidate) => !exteriorProblems(candidate, kit).length) ?? candidates[0];
}

/** Why a building cannot be turned at all, or null when it can. */
export function turnRefusal(building: Building): string | null {
  if (building.floors.some(({ stairsUp }) => stairsUp)) return 'Stairs only rise north, so remove them to turn the building.';
  if (planSize(building).width < 5) return 'The building must be at least 5 tiles wide to turn: its width becomes its depth.';
  return null;
}

/**
 * The building turned a quarter clockwise, seen from above: its west side becomes its north side. Its plan, massing
 * and courtyards turn with it; gable ridges swap axes and lean-tos fall towards the turned side. The entrance moves
 * back to the middle of the south wall, inside and out, as the camera only sees south walls. A block's archetype
 * width range measured its old width, so it is dropped. Returns why it cannot turn instead, when it cannot.
 */
export function turnBuilding(building: Building, kit?: ArchitectureKit): Building | string {
  const refusal = turnRefusal(building);
  if (refusal) return refusal;
  let turned = turnedPlan(building);
  const id = building.massing?.entrance.id ?? 'entrance';
  if (turned.floors[0].openings.some((opening) => opening.id === id)) {
    const moved = withSouthDoor(turned, id);
    if (!moved) return 'The turned plan has no room for an entrance in its south wall.';
    turned = moved;
  }
  if (turned.massing) {
    const moved = withSouthEntrance(turned, kit);
    if (!moved) return 'The turned exterior has no south wall for the entrance.';
    turned = moved;
  }
  return turned;
}
