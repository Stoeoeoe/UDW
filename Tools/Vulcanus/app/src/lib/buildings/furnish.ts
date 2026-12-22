import type { Building, FurnishingRule, RoomKind } from '../../types/building';
import type { ObjectDefinition, ObjectFurnishing, ObjectStance, TileArea } from '../../types/object';
import { buildGrid, footprintEdges, isFloor, isWall, type Grid } from './grid';
import { floorPlan } from './plan';
import { findRegions } from './rooms';
import { stairFlight, stairLanding } from './stairs';

type Cell = { x: number; y: number };

/**
 * The tiles an object blocks are the floor it takes. An object that blocks nothing, such as a rug, takes the floor
 * under its bottom row.
 */
export function objectFootprint({ tiles }: Pick<ObjectDefinition, 'tiles'>, blocks: (tileIndex: number) => boolean): TileArea {
  const blocking = tiles.filter(({ tileIndex }) => blocks(tileIndex));
  const bottom = Math.max(...tiles.map(({ y }) => y));
  const taken = blocking.length ? blocking : tiles.filter(({ y }) => y === bottom);
  const xs = taken.map(({ x }) => x);
  const ys = taken.map(({ y }) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x + 1, depth: Math.max(...ys) - y + 1 };
}

/**
 * An object a rule can choose: its tags, its size and the floor it takes, in its own tiles, and how it stands. Slot
 * points and the hang height are in tiles too.
 */
export interface FurnishingObject {
  id: string;
  tags: readonly string[];
  size: { width: number; depth: number };
  footprint: TileArea;
  furnishing?: ObjectFurnishing;
}

/** The project's objects as furnishing chooses them, with slot points turned from pixels into tiles. */
export function furnishingObjects(
  objects: readonly ObjectDefinition[],
  blocks: (object: ObjectDefinition, tileIndex: number) => boolean,
  tileSize: number,
): FurnishingObject[] {
  return objects.filter(({ tiles }) => tiles.length).map((object) => ({
    id: object.id,
    tags: object.tags ?? [],
    size: {
      width: Math.max(...object.tiles.map(({ x }) => x)) + 1,
      depth: Math.max(...object.tiles.map(({ y }) => y)) + 1,
    },
    footprint: objectFootprint(object, (index) => blocks(object, index)),
    ...(object.furnishing && { furnishing: {
      ...object.furnishing,
      ...(object.furnishing.slots && {
        slots: object.furnishing.slots.map((slot) => ({ ...slot, x: slot.x / tileSize, y: slot.y / tileSize })),
      }),
      ...(object.furnishing.hang !== undefined && { hang: object.furnishing.hang / tileSize }),
    } }),
  }));
}

/**
 * An object placed by a bake: its top-left on the plan's grid, in tiles, a fraction when a slot placed it. `on` marks
 * an object standing on another one, drawn over it; `under` one lying flat under everything, on whole tiles.
 */
export interface PlacedObject {
  objectId: string;
  room: string;
  rule: string;
  x: number;
  y: number;
  on?: boolean;
  under?: boolean;
  /** Tiles it is drawn higher than it stands: 1 against the outer north wall, below 0 down on the south wall; see {@link asDrawn}. */
  lift?: number;
}

/** Placed objects where they are drawn and baked: each lifted one moved up to meet the wall it stands against. */
export const asDrawn = (placed: readonly PlacedObject[]): PlacedObject[] =>
  placed.map(({ lift, ...object }) => (lift ? { ...object, y: object.y - lift } : object));

/** Objects that lie flat under everything, such as rugs. */
const liesFlat = (object: FurnishingObject) =>
  object.furnishing?.stance === 'rug' || object.furnishing?.stance === 'doormat';

/** A rule that placed fewer objects than it chose to, and why. */
export interface UnplacedRule {
  room: string;
  rule: string;
  missing: number;
  reason: 'no-object' | 'no-room';
}

/** A small deterministic generator, so the same building always furnishes the same way. */
function random(seed: string) {
  let state = 2166136261;
  for (let i = 0; i < seed.length; i++) state = Math.imul(state ^ seed.charCodeAt(i), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const key = ({ x, y }: Cell) => `${x},${y}`;
const cellOf = (cell: string) => {
  const [x, y] = cell.split(',').map(Number);
  return { x, y };
};

/** The floor cells inside the doors. */
function doorCells(building: Building, floor: number, grid: Grid) {
  const cells: Cell[] = [];
  for (const { kind, x, y } of floorPlan(building, floor).openings)
    if (kind === 'door')
      for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]])
        if (isFloor(grid, x + dx, y + dy)) cells.push({ x: x + dx, y: y + dy });
  return cells;
}

/**
 * The floor cells no object stands on: inside the doors, the stairs up and the cells past their top and at their
 * foot, and the stairs down from this floor with their landing.
 */
function clearCells(building: Building, floor: number, grid: Grid) {
  return new Set([...doorCells(building, floor, grid), ...stairCells(building, floor, grid)].map(key));
}

/** The stairs up with the cell at their foot, and the stairs down from this floor with their landing. */
function stairCells(building: Building, floor: number, grid: Grid) {
  const cells: Cell[] = [];
  const { stairsUp } = building.floors[floor];
  if (stairsUp) cells.push(...stairFlight(grid, stairsUp).run, { x: stairsUp.x, y: stairsUp.y + 1 });
  const below = floor > 0 ? building.floors[floor - 1].stairsUp : undefined;
  if (below) {
    const { run } = stairFlight(buildGrid(floorPlan(building, floor - 1)), below);
    const landing = stairLanding(grid, run);
    cells.push(...run, ...landing ? [landing.cell] : []);
  }
  return cells;
}

/** A rectangle of art on the plan, in tiles: what overlaps a hung object would hide it or be hidden by it. */
type Art = { x: number; y: number; width: number; depth: number };
const overlaps = (a: Art, b: Art) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.depth && b.y < a.y + a.depth;

const area = ({ x, y, width, depth }: TileArea) =>
  Array.from({ length: width * depth }, (_, n) => ({ x: x + (n % width), y: y + Math.floor(n / width) }));

/** Which walls a footprint stands against, along its whole side. */
function wallsAround(grid: Grid, { x, y, width, depth }: TileArea) {
  const columns = Array.from({ length: width }, (_, i) => x + i);
  const rows = Array.from({ length: depth }, (_, i) => y + i);
  return {
    back: columns.every((column) => isWall(grid, column, y - 1)),
    front: columns.every((column) => isWall(grid, column, y + depth)),
    west: rows.every((row) => isWall(grid, x - 1, row)),
    east: rows.every((row) => isWall(grid, x + width, row)),
  };
}

function fitsStance(grid: Grid, stance: ObjectStance | undefined, spot: TileArea) {
  if (!stance) return true;
  if (stance === 'free')
    return area({ x: spot.x - 1, y: spot.y - 1, width: spot.width + 2, depth: spot.depth + 2 })
      .every(({ x, y }) => !isWall(grid, x, y));
  const { back, front, west, east } = wallsAround(grid, spot);
  if (stance === 'back-corner') return back && (west || east);
  // The south wall is cut away in the view, so only a corner with a side wall counts against it.
  return stance === 'back-wall' ? back : stance === 'wall' ? back || west || east : (back || front) && (west || east);
}

/** Whether the free cells still form one area, so every part of the room stays reachable. */
function connected(free: Set<string>) {
  const [first] = free;
  if (first === undefined) return true;
  const seen = new Set([first]);
  const open = [first];
  while (open.length) {
    const [x, y] = open.pop()!.split(',').map(Number);
    for (const next of [`${x + 1},${y}`, `${x - 1},${y}`, `${x},${y + 1}`, `${x},${y - 1}`])
      if (free.has(next) && !seen.has(next)) {
        seen.add(next);
        open.push(next);
      }
  }
  return seen.size === free.size;
}

/** How far apart two cells are along the grid. */
const steps = (a: Cell, b: Cell) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/** The walls an object can visibly lean on: north, west and east. The south wall is cut away in the view. */
const leansOn = (grid: Grid, spot: TileArea, cell: Cell) => cell.y < spot.y + spot.depth && isWall(grid, cell.x, cell.y);

/** The cells along a footprint's four sides, just outside it. */
function sides({ x, y, width, depth }: TileArea): Cell[] {
  return [
    ...area({ x, y: y - 1, width, depth: 1 }), ...area({ x, y: y + depth, width, depth: 1 }),
    ...area({ x: x - 1, y, width: 1, depth }), ...area({ x: x + width, y, width: 1, depth }),
  ];
}

const centreOf = ({ x, y, width, depth }: TileArea) => ({ x: x + (width - 1) / 2, y: y + (depth - 1) / 2 });

/** Groups, and objects of a spread rule, keep this far apart; nearer, another counts against a spot. */
const GROUP_SPACING = 6;

/**
 * How good a spot is. An object that brings a group, such as a table with its stools, keeps away from the other
 * groups, so they spread over the room; so does an object of a spread rule, away from everything standing. Any other
 * object leans on walls and objects, so it joins what is there: furniture with its back to the north wall on both
 * alike, the rest most on the west and east walls, so they fill the sides and corners and leave the back wall to
 * that furniture.
 * Nothing likes to stand right inside a door, and objects against the back wall or free-standing keep to the room's
 * middle. An object of a rule `near` a tag keeps close to the nearest of `anchors`, the objects with that tag.
 */
function spotScore(grid: Grid, spot: TileArea, object: FurnishingObject,
  room: { taken: Set<string>; doors: Cell[]; middle: Cell; groups: Cell[] }, spread: boolean, anchors: Cell[]) {
  const stance = object.furnishing?.stance;
  const centre = centreOf(spot);
  const objects = sides(spot).filter((cell) => room.taken.has(key(cell))).length;
  const wallsAt = (cells: Cell[]) => cells.filter((cell) => isWall(grid, cell.x, cell.y)).length;
  const back = wallsAt(area({ ...spot, y: spot.y - 1, depth: 1 }));
  const side = wallsAt([...area({ ...spot, x: spot.x - 1, width: 1 }), ...area({ ...spot, x: spot.x + spot.width, width: 1 })]);
  const nearest = Math.min(GROUP_SPACING, ...room.groups.map((group) => steps(group, centre)));
  const fromDoor = Math.min(3, ...room.doors.map((door) => steps(door, centre)));
  const offMiddle = stance === 'free' ? steps(centre, room.middle) : stance === 'back-wall' ? Math.abs(centre.x - room.middle.x) : 0;
  const standing = [...room.taken].map((cell) => steps(cellOf(cell), centre));
  const leaning = spread ? Math.min(GROUP_SPACING, ...standing)
    : object.furnishing?.slots?.length ? nearest
      : backed(object) ? back + side + 2 * objects : 2 * side + 0.5 * back + objects;
  const fromAnchor = anchors.length ? Math.min(...anchors.map((anchor) => steps(anchor, centre))) : 0;
  return leaning - (3 - fromDoor) - 0.5 * offMiddle - fromAnchor;
}

/** Furniture with its back to the north wall, such as a wardrobe. */
const backed = ({ furnishing }: FurnishingObject) => furnishing?.stance === 'back-wall' || furnishing?.stance === 'back-corner';

/** What may stand in the open floor: free-standing objects and those that bring a group, such as a table. */
const standsInTheOpen = ({ furnishing }: FurnishingObject) => furnishing?.stance === 'free' || !!furnishing?.slots?.length;

/** Spots this close to the best score are equally good, so rooms vary without looking random. */
const SCORE_SLACK = 0.5;

/** How deep slots fill: a table's bowl may bring an apple, but no further. */
const SLOT_DEPTH = 3;

/** How likely an object along the outer south wall stands down on its cut top rather than short of it. */
const DROP_CHANCE = 0.5;

/** How tall, in tiles, an object's art must be to stand down on the cut south wall (24 px at 16 px tiles). */
const DROP_MIN_HEIGHT = 1.5;

/** The gap, in tiles, a hung object raised over furniture keeps above it. */
const HUNG_GAP = 0.125;

/** The cutaway's walls, in tiles: the inside back wall's height, which things hang on, and the outer walls' thickness. */
export interface CutawayWalls {
  height: number;
  thickness: number;
}

/**
 * Furnishes each room of a floor that has a kind, by its kind's rules in order. A rule chooses how many objects to
 * place within its count (once more for every `perTiles` floor tiles or `perWall` tiles of north wall), each one at
 * random among the objects with its tag. Tags steer the choice: the building's and the room's tags hold in all of the
 * room, a tagged area's only inside it. Objects sharing an area's tag are tried first and stand in that area, then those
 * sharing the room's tags, then the rest; slots choose the same way. A rule `onlyIn` a tag applies only where the tag
 * holds. Each object already in the room is half as likely to be chosen again, and a hung object hangs at
 * least a tile from a copy of itself, and furniture against the back wall never stands right beside its copy. A hung
 * object hangs on the north wall where nothing covers it, raised over furniture standing below it while it still fits
 * on the cutaway's `walls`; a rug lies
 * on open floor and a door mat inside a door, off the stairs and other rugs. Each other object stands where its stance
 * allows, keeps its clearance walkable, and stays out of the cells inside
 * doors and on the stairs and out of other objects' clearance; the room's free floor never splits in two. Only
 * free-standing objects and those that bring a group stand in the open; the rest touch a wall or another object. A
 * rule `near` a tag keeps its objects, rugs too, close to what has that tag, and hangs them over it. Of the
 * spots left it takes one of the best scored at random. Then its slots fill, each by its chance: objects beside it
 * stand on free floor near their point, objects on it stand exactly on their point, rugs under it lie on the tiles
 * nearest their point.
 */
export function furnishFloor(
  building: Building,
  floor: number,
  roomKinds: readonly RoomKind[],
  objects: readonly FurnishingObject[],
  walls?: CutawayWalls,
) {
  const buildingCounts = new Map<FurnishingRule, number>();
  if (roomKinds.some(({ rules }) => rules.some(({ maxPerBuilding }) => maxPerBuilding !== undefined))) {
    for (let index = 0; index < floor; index++)
      furnishFloorWithCounts(building, index, roomKinds, objects, buildingCounts, walls);
  }
  return furnishFloorWithCounts(building, floor, roomKinds, objects, buildingCounts, walls);
}

/** Furnish in floor order so the preview and bake spend each rule's building limit the same way. */
export function furnishBuilding(
  building: Building,
  roomKinds: readonly RoomKind[],
  objects: readonly FurnishingObject[],
  walls?: CutawayWalls,
) {
  const buildingCounts = new Map<FurnishingRule, number>();
  return building.floors.map((_, floor) =>
    furnishFloorWithCounts(building, floor, roomKinds, objects, buildingCounts, walls));
}

function furnishFloorWithCounts(
  building: Building,
  floor: number,
  roomKinds: readonly RoomKind[],
  objects: readonly FurnishingObject[],
  buildingCounts: Map<FurnishingRule, number>,
  walls?: CutawayWalls,
) {
  const floorCounts = new Map<FurnishingRule, number>();
  const grid = buildGrid(floorPlan(building, floor));
  const { regionAt, regions } = findRegions(grid);
  const plan = floorPlan(building, floor);
  const keepClear = clearCells(building, floor, grid);
  const stairs = new Set(stairCells(building, floor, grid).map(key));
  const doors = doorCells(building, floor, grid);
  // Things hang on a room's north wall: over floor cells with a plain wall north of them, not a door or window.
  const openings = new Set(plan.openings.map(key));
  const underWall = (cell: Cell) =>
    isWall(grid, cell.x, cell.y - 1) && !openings.has(key({ x: cell.x, y: cell.y - 1 })) && !stairs.has(key(cell));
  /**
   * The outer walls' inside faces stand within their own rows, short of the floor, so what stands against the north
   * wall all along its top is lifted a row to meet it, and what tall stands along the south wall may drop onto its cut
   * top, as far as the wall is thick. Only
   * where it is drawn moves: `y` stays its plan cell.
   */
  const outer = (x: number, y: number, side: 'north' | 'south') =>
    grid.footprint ? footprintEdges(grid, x, y).some((edge) => edge.side === side)
      : y === (side === 'north' ? 0 : grid.depth - 1);
  const outerNorth = (x: number, y: number) => outer(x, y, 'north');
  /** Whether the object is tall enough and its whole bottom edge runs along plain outer south wall, not a door or window. */
  const alongSouthWall = (object: FurnishingObject, at: Cell) => {
    if (liesFlat(object) || object.furnishing?.stance === 'wall-hung' || object.size.depth < DROP_MIN_HEIGHT) return false;
    const { footprint } = object;
    const below = at.y + footprint.y + footprint.depth;
    return area({ x: at.x + footprint.x, y: below, width: footprint.width, depth: 1 })
      .every((cell) => outer(cell.x, cell.y, 'south') && !openings.has(key(cell)));
  };
  const liftOf = (object: FurnishingObject, at: Cell) => {
    if (liesFlat(object) || object.furnishing?.stance === 'wall-hung') return 0;
    const { footprint } = object;
    const top = at.y + footprint.y - 1;
    return area({ x: at.x + footprint.x, y: top, width: footprint.width, depth: 1 })
      .every(({ x }) => outerNorth(x, top)) ? 1 : 0;
  };
  const placed: PlacedObject[] = [];
  const unplaced: UnplacedRule[] = [];
  for (const room of building.floors[floor].rooms) {
    const kind = roomKinds.find(({ id }) => id === room.kind);
    const region = regions[regionAt[room.at.y]?.[room.at.x] ?? -1];
    if (!kind || !region) continue;
    const roll = random(`${building.id}/${building.furnishingSeed ?? 0}/${floor}/${room.id}`);
    const pick = <T,>(list: readonly T[]) => list[Math.floor(roll() * list.length)];
    /** How many of each object the room has, so each one already there is half as likely to be chosen again. */
    const uses = new Map<string, number>();
    const weightOf = (object: FurnishingObject) => (object.furnishing?.weight ?? 1) / 2 ** (uses.get(object.id) ?? 0);
    /** The objects in the order they are tried: each next one drawn at random by its weight. */
    const weightedOrder = (list: readonly FurnishingObject[]) => {
      const left = [...list];
      const order: FurnishingObject[] = [];
      while (left.length) {
        let at = roll() * left.reduce((sum, object) => sum + weightOf(object), 0);
        const index = left.findIndex((object) => (at -= weightOf(object)) < 0);
        // Rounding can leave the draw just past the last weight.
        order.push(...left.splice(index < 0 ? left.length - 1 : index, 1));
      }
      return order;
    };
    const inRoom = new Set(region.cells.map(key));
    const middle = {
      x: region.cells.reduce((sum, { x }) => sum + x, 0) / region.cells.length,
      y: region.cells.reduce((sum, { y }) => sum + y, 0) / region.cells.length,
    };
    const taken = new Set<string>();
    /** The cells each object stands on, so furniture against the back wall never stands right beside its copy. */
    const cellsOf = new Map<string, Set<string>>();
    /** What stands or lies in the room, for rules `near` its tags. */
    const present: { tags: readonly string[]; centre: Cell }[] = [];
    const reserved = new Set<string>();
    const groups: Cell[] = [];
    const wall = region.cells.filter(underWall);
    const hung: Art[] = [];
    const hungIds: string[] = [];
    const hungCopies = (object: FurnishingObject) => hung.filter((_, index) => hungIds[index] === object.id);
    const standing: Art[] = [];
    // Rugs cover whole tiles and never overlap each other.
    const rugs = new Set<string>();
    const rugCells = (object: FurnishingObject, origin: Cell) => area({ ...origin, ...object.size }).map(key);
    /** Whether a rug fits with its top-left at `origin`: in the room, off the stairs and other rugs. */
    const rugFits = (cells: string[]) => cells.every((cell) => inRoom.has(cell) && !stairs.has(cell) && !rugs.has(cell));
    const artAt = (object: FurnishingObject, at: Cell): Art => ({ ...at, width: object.size.width, depth: object.size.depth });

    /** The cells the object would take with its top-left at `origin`, and its clearance, or nothing if it does not fit. */
    const fit = (object: FurnishingObject, origin: Cell, withClearance: boolean) => {
      const { footprint, furnishing } = object;
      const cells = area({ x: origin.x + footprint.x, y: origin.y + footprint.y, width: footprint.width, depth: footprint.depth })
        .map(key);
      if (cells.some((cell) => !inRoom.has(cell) || taken.has(cell) || keepClear.has(cell) || reserved.has(cell))) return;
      if (hung.some((art) => overlaps(art, artAt(object, { ...origin, y: origin.y - liftOf(object, origin) })))) return;
      const clearance = withClearance ? (furnishing?.clearance ?? [])
        .flatMap((clear) => area({ ...clear, x: origin.x + clear.x, y: origin.y + clear.y }).map(key)) : [];
      if (clearance.some((cell) => !inRoom.has(cell) || taken.has(cell))) return;
      if (!connected(new Set([...inRoom].filter((cell) => !taken.has(cell) && !cells.includes(cell))))) return;
      return { cells, clearance };
    };

    /** The cells of objects standing against a wall: what else may lean on them. */
    const walled = new Set<string>();
    /** Places an object with its top-left at `at`, drawn `lift` rows higher: its own, or for a slot its parent's. */
    const put = (object: FurnishingObject, at: Cell, rule: string, on: boolean, cells: string[] = [], clearance: string[] = [],
      lift = liftOf(object, at)) => {
      uses.set(object.id, (uses.get(object.id) ?? 0) + 1);
      if (!on && object.furnishing?.stance !== 'wall-hung')
        present.push({ tags: object.tags, centre: centreOf({ ...at, width: object.size.width, depth: object.size.depth }) });
      if (liesFlat(object)) {
        for (const cell of rugCells(object, at)) rugs.add(cell);
        placed.push({ objectId: object.id, room: room.id, rule, x: at.x, y: at.y, under: true });
        return;
      }
      for (const cell of cells) taken.add(cell);
      const against = cells.map(cellOf).some((cell) => {
        const spot = { ...cell, width: 1, depth: 1 };
        return sides(spot).some((next) => leansOn(grid, spot, next));
      });
      if (against) for (const cell of cells) walled.add(cell);
      cellsOf.set(object.id, new Set([...(cellsOf.get(object.id) ?? []), ...cells]));
      for (const cell of clearance) reserved.add(cell);
      placed.push({ objectId: object.id, room: room.id, rule, x: at.x, y: at.y, ...(on && { on }), ...(lift && { lift }) });
      if (!on && object.furnishing?.stance === 'wall-hung') {
        hung.push(artAt(object, at));
        hungIds.push(object.id);
      } else if (!on) standing.push(artAt(object, { ...at, y: at.y - lift }));
      if (object.furnishing?.slots?.length && !on)
        groups.push(centreOf({ ...object.footprint, x: at.x + object.footprint.x, y: at.y + object.footprint.y }));
    };

    /** Fills the slots of an object placed with its top-left at `at`. */
    const fillSlots = (parent: FurnishingObject, at: Cell, rule: string, on: boolean, depth: number, lift: number) => {
      if (depth >= SLOT_DEPTH) return;
      for (const slot of parent.furnishing?.slots ?? []) {
        if (roll() >= (slot.chance ?? 1)) continue;
        const choices = objects.filter(({ tags }) => tags.includes(slot.tag));
        if (!choices.length) continue;
        // Tags steer what comes with an object too, such as fish on a fisher's table.
        const [child] = tagOrder(choices);
        // The child's bottom centre goes on the slot's point.
        const origin = { x: at.x + slot.x - child.size.width / 2, y: at.y + slot.y - child.size.depth };
        const slotRule = `${rule}-${slot.id}`;
        if (slot.kind === 'on') {
          put(child, origin, slotRule, true, [], [], lift);
          fillSlots(child, origin, slotRule, true, depth + 1, lift);
          continue;
        }
        if (on) continue;
        if (slot.kind === 'under') {
          const tile = { x: Math.round(origin.x), y: Math.round(origin.y) };
          if (liesFlat(child) && rugFits(rugCells(child, tile))) put(child, tile, slotRule, false);
          continue;
        }
        const fits = fit(child, { x: Math.round(origin.x), y: Math.round(origin.y) }, false);
        if (!fits) continue;
        put(child, origin, slotRule, false, fits.cells, [], lift);
        fillSlots(child, origin, slotRule, false, depth + 1, lift);
      }
    };

    /**
     * Every spot on the north wall a hung object could take, where nothing standing or hung covers it, scored: over the
     * nearest of its `anchors` when it has any, else away from the other hung objects and towards the middle of the wall.
     */
    const wallSpotsFor = (object: FurnishingObject, anchors: Cell[]) => {
      const under = new Set(wall.map(key));
      return wall.flatMap((cell) => {
        const columns = area({ ...cell, width: object.size.width, depth: 1 });
        if (!columns.every((column) => under.has(key(column)))) return [];
        let origin = { x: cell.x, y: cell.y - (object.furnishing?.hang ?? 0) - object.size.depth };
        let art = artAt(object, origin);
        // Over furniture standing below, it hangs higher, as long as it stays on the wall.
        const below = standing.filter((other) => overlaps(other, art));
        if (below.length) {
          if (!walls) return [];
          origin = { ...origin, y: Math.min(...below.map((other) => other.y)) - HUNG_GAP - object.size.depth };
          art = artAt(object, origin);
          const wallTop = cell.y - walls.height - (outerNorth(cell.x, cell.y - 1) ? 1 - walls.thickness : 0);
          if (origin.y < wallTop) return [];
        }
        if ([...hung, ...standing].some((other) => overlaps(other, art))) return [];
        // A copy hangs at least a tile away.
        const widened = { ...art, x: art.x - 1, width: art.width + 2 };
        if (hungCopies(object).some((other) => overlaps(other, widened))) return [];
        const centre = cell.x + object.size.width / 2;
        const spacing = Math.min(4, ...hung.map((other) => Math.abs(other.x + other.width / 2 - centre)));
        const score = anchors.length ? -Math.min(...anchors.map((anchor) => Math.abs(anchor.x + 0.5 - centre)))
          : spacing - 0.25 * Math.abs(centre - middle.x - 0.5);
        return [{ origin, cells: [] as string[], clearance: [] as string[], score }];
      });
    };

    /**
     * Every spot a rug could take on its own, scored: a rug on open floor, clear of furniture, towards its anchors or else
     * the middle of the room; a door mat centred on a door's inside cell.
     */
    const rugSpotsFor = (object: FurnishingObject, anchors: Cell[]) => region.cells.flatMap((origin) => {
      const cells = rugCells(object, origin);
      if (!rugFits(cells)) return [];
      const centre = { x: origin.x + (object.size.width - 1) / 2, y: origin.y + (object.size.depth - 1) / 2 };
      const spot = { origin, cells: [] as string[], clearance: [] as string[] };
      if (object.furnishing?.stance === 'doormat') {
        const door = doors.find((cell) => cells.includes(key(cell)));
        return door ? [{ ...spot, score: -steps(centre, door) }] : [];
      }
      if (cells.some((cell) => taken.has(cell))) return [];
      return [{ ...spot, score: anchors.length
        ? -Math.min(...anchors.map((anchor) => steps(anchor, centre))) : -0.5 * steps(centre, middle) }];
    });

    // Tags steer the furnishing: the building's and the room's hold everywhere in it, an area's only inside it.
    const roomTags = new Set([...(building.tags ?? []), ...(room.tags ?? [])]);
    const areas = (plan.areas ?? [])
      .map((tagged) => ({ tags: tagged.tags, cells: new Set(area(tagged).map(key).filter((cell) => inRoom.has(cell))) }))
      .filter(({ cells }) => cells.size);
    const areasWith = (tags: readonly string[]) => areas.filter((tagged) => tagged.tags.some((tag) => tags.includes(tag)));
    /** Whether the object at `origin` lies, stands or hangs over cells of the areas, or there are none to keep to. */
    const within = (object: FurnishingObject, origin: Cell, keepTo: typeof areas) => {
      if (!keepTo.length) return true;
      const { footprint, furnishing, size } = object;
      const cells = liesFlat(object) ? rugCells(object, origin)
        : furnishing?.stance === 'wall-hung'
          ? area({ x: origin.x, y: origin.y + (furnishing.hang ?? 0) + size.depth, width: size.width, depth: 1 }).map(key)
          : area({ x: origin.x + footprint.x, y: origin.y + footprint.y, width: footprint.width, depth: footprint.depth }).map(key);
      return cells.every((cell) => keepTo.some((tagged) => tagged.cells.has(cell)));
    };
    /** First the objects sharing an area's tag, then those sharing the room's, then the rest; each group by weight. */
    const tagOrder = (list: readonly FurnishingObject[]) => {
      const rank = ({ tags }: FurnishingObject) => areasWith(tags).length ? 0 : tags.some((tag) => roomTags.has(tag)) ? 1 : 2;
      return [0, 1, 2].flatMap((level) => {
        const group = list.filter((object) => rank(object) === level);
        return group.length ? weightedOrder(group) : [];
      });
    };

    /**
     * Every spot the object could take, scored. Only what `standsInTheOpen` may stand clear of walls; the rest touch a
     * wall or an object that does, so piles stay one deep from the wall,
     * and furniture against the back wall never stands right beside a copy of itself.
     */
    const spotsFor = (object: FurnishingObject, spread: boolean, anchors: Cell[]) => {
      const { footprint, furnishing } = object;
      if (furnishing?.stance === 'wall-hung') return wallSpotsFor(object, anchors);
      if (liesFlat(object)) return rugSpotsFor(object, anchors);
      return region.cells.flatMap((corner) => {
        const spot = { ...corner, width: footprint.width, depth: footprint.depth };
        if (!fitsStance(grid, furnishing?.stance, spot)) return [];
        const around = sides(spot);
        const copies = backed(object) ? cellsOf.get(object.id) : undefined;
        if (copies && around.some((cell) => copies.has(key(cell)))) return [];
        if (!standsInTheOpen(object) && !around.some((cell) => leansOn(grid, spot, cell) || walled.has(key(cell))))
          return [];
        const origin = { x: spot.x - footprint.x, y: spot.y - footprint.y };
        const fits = fit(object, origin, true);
        return fits
          ? [{ origin, ...fits, score: spotScore(grid, spot, object, { taken, doors, middle, groups }, spread, anchors) }]
          : [];
      });
    };

    for (const rule of kind.rules) {
      // A rule for a tag the room does not have applies only within the room's areas that have it.
      const ruleAreas = rule.onlyIn && !roomTags.has(rule.onlyIn) ? areasWith([rule.onlyIn]) : [];
      if (rule.onlyIn && !roomTags.has(rule.onlyIn) && !ruleAreas.length) continue;
      const [fewest, most] = rule.count;
      const times = Math.max(1, rule.perTiles ? Math.round(region.cells.length / rule.perTiles) : 1,
        rule.perWall ? Math.round(wall.length / rule.perWall) : 1);
      let count = 0;
      for (let time = 0; time < times; time++) count += fewest + Math.floor(roll() * (most - fewest + 1));
      const onFloor = floorCounts.get(rule) ?? 0;
      const inBuilding = buildingCounts.get(rule) ?? 0;
      count = Math.min(count, (rule.maxPerFloor ?? Infinity) - onFloor, (rule.maxPerBuilding ?? Infinity) - inBuilding);
      if (count === 0) continue;
      const choices = objects.filter(({ tags }) => tags.includes(rule.tag));
      const near = rule.near;
      const anchors = near ? present.filter(({ tags }) => tags.includes(near)).map(({ centre }) => centre) : [];
      let missing = 0;
      for (let i = 0; i < count; i++) {
        if (!choices.length) {
          missing = count;
          break;
        }
        // Another object with the tag, such as a smaller one, stands in when the one chosen does not fit.
        const order = tagOrder(choices);
        let choice: { object: FurnishingObject; scored: ReturnType<typeof spotsFor> } | undefined;
        for (const object of order) {
          const keepTo = areasWith(object.tags);
          const scored = spotsFor(object, rule.spread ?? false, anchors)
            .filter(({ origin }) => within(object, origin, ruleAreas) && within(object, origin, keepTo));
          if (scored.length) {
            choice = { object, scored };
            break;
          }
        }
        if (!choice) {
          missing++;
          continue;
        }
        const { object, scored } = choice;
        const best = Math.max(...scored.map(({ score }) => score));
        const { origin, cells, clearance } = pick(scored.filter(({ score }) => score >= best - SCORE_SLACK));
        const lift = liftOf(object, origin) ||
          (walls && alongSouthWall(object, origin) && roll() < DROP_CHANCE ? -walls.thickness : 0);
        put(object, origin, rule.id, false, cells, clearance, lift);
        // What comes with a hung object hangs on it; what comes with a lifted or dropped one moves with it.
        fillSlots(object, origin, rule.id, object.furnishing?.stance === 'wall-hung', 0, lift);
      }
      const placedCount = count - missing;
      if (rule.maxPerFloor !== undefined) floorCounts.set(rule, onFloor + placedCount);
      if (rule.maxPerBuilding !== undefined) buildingCounts.set(rule, inBuilding + placedCount);
      if (missing) unplaced.push({ room: room.id, rule: rule.id, missing, reason: choices.length ? 'no-room' : 'no-object' });
    }
  }
  return { placed, unplaced };
}
