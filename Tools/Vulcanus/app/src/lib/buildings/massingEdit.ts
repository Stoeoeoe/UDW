import type { BlockRoof, Building, BuildingArea, BuildingBlock, BuildingHole, BuildingMassing, CompassSide, CompoundWall } from '../../types/building';
import type { ArchitectureKit } from './architectureKit';
import { exteriorTiles, exteriorWallFaces, lowestWindowBase, openingCentre } from './exterior';
import { buildGrid, draggedRectangle, insideArea, isInside, isOpenAir, wallDirections } from './grid';
import { floorPlan } from './plan';
import { compoundWallAt, movedWall, movedWallPoint, movedWallSide, rectangleWall, withWall } from './compoundWallEdit';

type Point = { x: number; y: number };
/** Something on the massing an author can select. */
export type MassingItem = { kind: 'block' | 'hole' | 'window' | 'door' | 'wall'; id: string } | { kind: 'entrance' };
/** A window or the entrance: a tile and the side of it the opening faces; a window may sit half a tile further on. */
type Marker = Point & { side: CompassSide; halfStep?: boolean };

/** Share of a tile next to a wall edge that picks the opening on that edge. */
const EDGE_PICK = 0.3;

const direction = (side: CompassSide) => wallDirections.find((entry) => entry.side === side)!;

export function roofLabel(roof: BlockRoof) {
  if (roof.kind === 'flat') return 'flat';
  if (roof.kind === 'hip') return 'hip';
  if (roof.kind === 'shed') return `shed falling ${roof.side}`;
  return roof.ridge === 'x' ? 'gable east–west' : 'gable north–south';
}

/** The massing item under a point in tiles: an opening on the wall edge nearest it, then a wall, a hole, a block. */
export function massingAt(massing: BuildingMassing, point: Point): MassingItem | null {
  const cell = { x: Math.floor(point.x), y: Math.floor(point.y) };
  // Just inside the opening's wall, within half a tile of its centre along it.
  const near = (opening: Marker) => {
    const { dx, dy } = direction(opening.side);
    const line = dx ? opening.x + Number(dx > 0) : opening.y + Number(dy > 0);
    const inward = (dx ? line - point.x : line - point.y) * (dx + dy);
    const along = (dx ? point.y : point.x) - openingCentre(opening);
    return inward >= 0 && inward < EDGE_PICK && Math.abs(along) < 0.5;
  };
  const window = (massing.windows ?? []).find(near);
  if (window) return { kind: 'window', id: window.id };
  if (near(massing.entrance)) return { kind: 'entrance' };
  const door = (massing.doors ?? []).find(near);
  if (door) return { kind: 'door', id: door.id };
  const wall = compoundWallAt(massing, point);
  if (wall) return { kind: 'wall', id: wall.id };
  const hole = (massing.holes ?? []).find((area) => insideArea(area, cell.x, cell.y));
  if (hole) return { kind: 'hole', id: hole.id };
  // The smallest block wins where blocks overlap, so a tower inside a hall stays reachable.
  const blocks = massing.blocks.filter((area) => insideArea(area, cell.x, cell.y))
    .sort((a, b) => a.width * a.depth - b.width * b.depth);
  return blocks.length ? { kind: 'block', id: blocks[0].id } : null;
}


/**
 * Where a block's label goes: the middle of its largest part not covered by a smaller block, so overlapping blocks
 * label different places. `width` and `depth` are that part's size in tiles.
 */
export function labelAnchor(massing: BuildingMassing, block: BuildingBlock) {
  const area = (entry: BuildingArea) => entry.width * entry.depth;
  const smaller = massing.blocks.filter((other) => other !== block && area(other) < area(block));
  const free = new Set<string>();
  for (let y = block.y; y < block.y + block.depth; y++)
    for (let x = block.x; x < block.x + block.width; x++)
      if (!smaller.some((other) => insideArea(other, x, y))) free.add(`${x},${y}`);
  let best: Point[] = [];
  const seen = new Set<string>();
  for (const start of free) {
    if (seen.has(start)) continue;
    const [sx, sy] = start.split(',').map(Number);
    const part: Point[] = [];
    const queue = [{ x: sx, y: sy }];
    seen.add(start);
    while (queue.length) {
      const cell = queue.pop()!;
      part.push(cell);
      for (const { dx, dy } of wallDirections) {
        const key = `${cell.x + dx},${cell.y + dy}`;
        if (free.has(key) && !seen.has(key)) {
          seen.add(key);
          queue.push({ x: cell.x + dx, y: cell.y + dy });
        }
      }
    }
    if (part.length > best.length) best = part;
  }
  if (!best.length) return { x: block.x + block.width / 2, y: block.y + block.depth / 2, width: block.width, depth: block.depth };
  const left = Math.min(...best.map(({ x }) => x));
  const right = Math.max(...best.map(({ x }) => x)) + 1;
  const top = Math.min(...best.map(({ y }) => y));
  const bottom = Math.max(...best.map(({ y }) => y)) + 1;
  return { x: (left + right) / 2, y: (top + bottom) / 2, width: right - left, depth: bottom - top };
}

/** The first `prefix-n` not taken, counting from one more than the items already there. */
export function nextMassingId(prefix: string, taken: readonly { id: string }[]) {
  let index = taken.length + 1;
  while (taken.some(({ id }) => id === `${prefix}-${index}`)) index++;
  return `${prefix}-${index}`;
}

/** The massing without the feature, its block and its windows. */
export function withoutFeature(massing: BuildingMassing, id: string): BuildingMassing {
  return {
    ...massing,
    features: (massing.features ?? []).filter((feature) => feature.id !== id),
    blocks: massing.blocks.filter((block) => block.feature !== id),
    windows: (massing.windows ?? []).filter((window) => window.feature !== id),
  };
}

/** The building without the selected block, hole or window. The entrance and a last block cannot go. */
export function withoutMassingItem(building: Building, kind: string, item: string): Building | undefined {
  const massing = building.massing!;
  if (kind === 'feature' && (massing.blocks.length > 1 || !massing.blocks.some(({ feature }) => feature === item)))
    return { ...building, massing: withoutFeature(massing, item) };
  const feature = kind === 'block' ? massing.blocks.find(({ id }) => id === item)?.feature : undefined;
  if (feature && massing.blocks.length > 1) return { ...building, massing: withoutFeature(massing, feature) };
  if (kind === 'block' && massing.blocks.length > 1)
    return { ...building, massing: { ...massing, blocks: massing.blocks.filter(({ id }) => id !== item) } };
  if (kind === 'hole')
    return { ...building, massing: { ...massing, holes: massing.holes!.filter(({ id }) => id !== item) } };
  if (kind === 'window')
    return { ...building, massing: { ...massing, windows: massing.windows!.filter(({ id }) => id !== item) } };
  if (kind === 'door')
    return { ...building, massing: { ...massing, doors: massing.doors!.filter(({ id }) => id !== item) } };
  if (kind === 'wall')
    return { ...building, massing: { ...massing, walls: massing.walls!.filter(({ id }) => id !== item) } };
}

/** Which edges of an area a point grabs, within a quarter tile of them; none when it is not on an edge. */
export type AreaHandle = { west?: true; east?: true; north?: true; south?: true };
const HANDLE_PICK = 0.25;

export function areaHandle({ x, y, width, depth }: BuildingArea, point: Point): AreaHandle | null {
  if (point.x < x - HANDLE_PICK || point.x > x + width + HANDLE_PICK ||
    point.y < y - HANDLE_PICK || point.y > y + depth + HANDLE_PICK) return null;
  const handle: AreaHandle = {};
  if (Math.abs(point.x - x) <= HANDLE_PICK) handle.west = true;
  else if (Math.abs(point.x - x - width) <= HANDLE_PICK) handle.east = true;
  if (Math.abs(point.y - y) <= HANDLE_PICK) handle.north = true;
  else if (Math.abs(point.y - y - depth) <= HANDLE_PICK) handle.south = true;
  return Object.keys(handle).length ? handle : null;
}

/** The resize cursor for the edges a handle grabs. */
export const handleCursor = (handle: AreaHandle) =>
  (handle.west || handle.east) && (handle.north || handle.south)
    ? (handle.west ? handle.north : handle.south) ? 'nwse-resize' : 'nesw-resize'
    : handle.west || handle.east ? 'ew-resize' : 'ns-resize';

/**
 * An area moved by whole tiles, or with its grabbed edges moved, at least a tile. It may leave the massing's west or
 * north edge; the massing shifts back to the origin when it is saved.
 */
export function draggedArea<T extends BuildingArea>(area: T, by: Point, handle?: AreaHandle): T {
  const dx = Math.round(by.x);
  const dy = Math.round(by.y);
  if (!handle) return { ...area, x: area.x + dx, y: area.y + dy };
  let [west, east, north, south] = [area.x, area.x + area.width, area.y, area.y + area.depth];
  if (handle.west) west = Math.min(east - 1, west + dx);
  if (handle.east) east = Math.max(west + 1, east + dx);
  if (handle.north) north = Math.min(south - 1, north + dy);
  if (handle.south) south = Math.max(north + 1, south + dy);
  return { ...area, x: west, y: north, width: east - west, depth: south - north };
}

/**
 * The massing moved so that its blocks start at the origin, when a block or hole was moved, resized or drawn west or
 * north of it. Everything else that reads the massing counts from the origin.
 */
export function massingAtOrigin(massing: BuildingMassing): BuildingMassing {
  const areas = [...massing.blocks, ...massing.holes ?? [], ...(massing.walls ?? []).flatMap(({ points }) => points)];
  const dx = Math.max(0, -Math.min(...areas.map(({ x }) => x)));
  const dy = Math.max(0, -Math.min(...areas.map(({ y }) => y)));
  if (!dx && !dy) return massing;
  const shift = <T extends Point>(item: T): T => ({ ...item, x: item.x + dx, y: item.y + dy });
  return {
    ...massing,
    blocks: massing.blocks.map(shift),
    ...(massing.holes && { holes: massing.holes.map(shift) }),
    entrance: shift(massing.entrance),
    ...(massing.doors && { doors: massing.doors.map(shift) }),
    ...(massing.windows && { windows: massing.windows.map(shift) }),
    ...(massing.features && { features: massing.features.map(shift) }),
    ...(massing.walls && { walls: massing.walls.map((wall) => ({ ...wall, points: wall.points.map(shift),
      ...(wall.gates && { gates: wall.gates.map(shift) }) })) }),
  };
}

/**
 * The outside wall face of the shell nearest a point, within half a tile of it. With `halfSteps`, as for windows, the
 * line between two tiles of the same wall is a spot too, each spot reaching a quarter tile either way along the wall.
 */
export function wallEdgeAt(massing: BuildingMassing, point: Point, halfSteps = false, side?: CompassSide): Marker | null {
  const faces = exteriorWallFaces(massing);
  const has = new Set(faces.map(({ x, y, side }) => `${x},${y},${side}`));
  const reach = halfSteps ? 0.25 : 0.5;
  let best: Marker | null = null;
  let distance = 0.5;
  for (const face of faces) {
    if (side && side !== face.side) continue;
    const { dx, dy } = direction(face.side);
    const next = dx ? `${face.x},${face.y + 1},${face.side}` : `${face.x + 1},${face.y},${face.side}`;
    const spots: Marker[] = halfSteps && has.has(next) ? [face, { ...face, halfStep: true }] : [face];
    for (const spot of spots) {
      const line = dx ? face.x + 0.5 + dx / 2 : face.y + 0.5 + dy / 2;
      const across = Math.abs((dx ? point.x : point.y) - line);
      const along = Math.max(0, Math.abs((dx ? point.y : point.x) - openingCentre(spot)) - reach);
      const away = Math.hypot(across, along);
      if (away < distance) [best, distance] = [spot, away];
    }
  }
  return best;
}

/**
 * The massing with a block or hole replaced. A moved block carries the openings on its own tiles along; a resized one
 * carries those on a moved edge with the edge, and keeps those on the other edges within its new length. A feature's
 * block moves with its windows and its record, and is not resized: its kit module gives its shape.
 */
export function withArea(massing: BuildingMassing, kind: 'block' | 'hole', area: BuildingBlock | BuildingHole): BuildingMassing {
  if (kind === 'hole') return { ...massing, holes: massing.holes!.map((hole) => hole.id === area.id ? area : hole) };
  const before = massing.blocks.find(({ id }) => id === area.id)!;
  const blocks = massing.blocks.map((block) => block.id === area.id ? area as BuildingBlock : block);
  const [dx, dy] = [area.x - before.x, area.y - before.y];
  const resized = before.width !== area.width || before.depth !== area.depth;
  const clamp = (value: number, from: number, size: number) => Math.max(from, Math.min(from + size - 1, value));
  const onEdge = ({ x, y, side }: Marker) =>
    side === 'west' ? x === before.x : side === 'east' ? x === before.x + before.width - 1
      : side === 'north' ? y === before.y : y === before.y + before.depth - 1;
  const resize = <T extends Marker>(opening: T): T => !onEdge(opening) ? opening
    : opening.side === 'west' || opening.side === 'east'
      ? { ...opening, x: opening.side === 'west' ? area.x : area.x + area.width - 1,
        y: clamp(opening.y, area.y, area.depth - Number(!!opening.halfStep)) }
      : { ...opening, y: opening.side === 'north' ? area.y : area.y + area.depth - 1,
        x: clamp(opening.x, area.x, area.width - Number(!!opening.halfStep)) };
  const carry = <T extends Marker>(opening: T): T => !insideArea(before, opening.x, opening.y) ||
    massing.blocks.some((other) => other !== before && insideArea(other, opening.x, opening.y)) ? opening
    : resized ? resize(opening) : { ...opening, x: opening.x + dx, y: opening.y + dy };
  const result = { ...massing, blocks, entrance: carry(massing.entrance), doors: massing.doors?.map(carry),
    windows: massing.windows?.map(carry) };
  if (!before.feature) return result;
  if (resized) return massing;
  const moved = <T extends Point>(item: T): T => ({ ...item, x: item.x + dx, y: item.y + dy });
  return { ...result,
    features: massing.features?.map((feature) => feature.id === before.feature ? moved(feature) : feature),
    windows: massing.windows?.map((window) => window.feature === before.feature ? moved(window) : carry(window)) };
}

/** The massing with the entrance or a window moved onto a wall edge. */
export function withOpeningAt(massing: BuildingMassing, item: MassingItem, at: Marker): BuildingMassing {
  if (item.kind === 'entrance') return { ...massing, entrance: { ...massing.entrance, ...at } };
  if (item.kind === 'door')
    return { ...massing, doors: massing.doors!.map((door) => door.id === item.id ? { ...door, ...at } : door) };
  if (item.kind !== 'window') return massing;
  return { ...massing, windows: massing.windows!.map((window) => window.id === item.id
    ? { ...window, ...at, halfStep: at.halfStep || undefined } : window) };
}

/**
 * A new block over a drawn area, with the first block's storeys, wall height and roof, or a new hole. Returns the
 * new ID.
 */
export function withDrawnArea(massing: BuildingMassing, kind: 'block' | 'hole', area: BuildingArea) {
  if (kind === 'hole') {
    const holes = massing.holes ?? [];
    const id = nextMassingId('hole', holes);
    return { massing: { ...massing, holes: [...holes, { id, ...area }] }, id };
  }
  const id = nextMassingId('block', massing.blocks);
  const { storeys, height, roof } = massing.blocks[0];
  const block: BuildingBlock = { id, ...area, storeys, ...(height === undefined ? {} : { height }), roof };
  return { massing: { ...massing, blocks: [...massing.blocks, block] }, id };
}

/** The massing with a new free-standing wall through the points. Returns the new ID. */
export function withDrawnWall(massing: BuildingMassing, wall: Pick<CompoundWall, 'points' | 'closed'>) {
  const walls = massing.walls ?? [];
  const id = nextMassingId('wall', walls);
  return { massing: { ...massing, walls: [...walls, { id, ...wall }] }, id };
}

/** A new medium window on a wall face, one tile up, or just clear of the roof in front on a wall above a lower block. */
export function withWindowAt(massing: BuildingMassing, at: Marker, kit?: ArchitectureKit) {
  const windows = massing.windows ?? [];
  const id = nextMassingId('window', windows);
  const bottom = Math.max(1, kit ? lowestWindowBase(massing, kit, at) : 0);
  return { massing: { ...massing, windows: [...windows, { id, ...at, size: 'medium' as const, bottom }] }, id };
}

/** Ground floor doors that lead outside or into a court but have no outside end yet. */
export function unlinkedDoors(building: Building) {
  const { entrance, doors = [] } = building.massing!;
  const grid = buildGrid(floorPlan(building, 0));
  return building.floors[0].openings.filter(({ id, kind, x, y }) =>
    kind === 'door' && id !== entrance.id && !doors.some((door) => door.id === id) &&
    wallDirections.some(({ dx, dy }) => !isInside(grid, x + dx, y + dy) || isOpenAir(grid, x + dx, y + dy)));
}

/** The outside end of the first ground floor door without one, on a wall edge. Returns the door's ID. */
export function withDoorAt(building: Building, at: Marker) {
  const [door] = unlinkedDoors(building);
  if (!door) return;
  const massing = building.massing!;
  return { massing: { ...massing, doors: [...massing.doors ?? [], { id: door.id, ...at }] }, id: door.id };
}

/**
 * A drag in progress on the massing: moving or resizing an item, moving one of a wall's points or pushing one of its
 * sides, or drawing a new block, hole or rectangular wall.
 */
export type MassingDrag = { from: Point; to: Point } &
  ({ kind: 'move'; item: MassingItem; handle?: AreaHandle; point?: number; side?: number } | { kind: 'draw'; area: 'block' | 'hole' | 'wall' });

/** The block or hole an item names. */
export const massingArea = (massing: BuildingMassing, item: { kind: string; id?: string } | null) =>
  item?.kind === 'block' ? massing.blocks.find(({ id }) => id === item.id)
    : item?.kind === 'hole' ? massing.holes?.find(({ id }) => id === item.id) : undefined;

/** The massing as a drag would leave it, and the ID of a drawn block or hole. Openings move to the wall edge nearest. */
export function draggedMassing(massing: BuildingMassing, drag: MassingDrag): { massing: BuildingMassing; id?: string } {
  if (drag.kind === 'draw') return drag.area === 'wall' ? withDrawnWall(massing, rectangleWall(drag.from, drag.to))
    : withDrawnArea(massing, drag.area, draggedRectangle(drag.from, drag.to));
  const { item } = drag;
  if (item.kind === 'wall') {
    const by = { x: Math.floor(drag.to.x) - Math.floor(drag.from.x), y: Math.floor(drag.to.y) - Math.floor(drag.from.y) };
    return { massing: withWall(massing, item.id, (wall) => drag.point !== undefined
      ? movedWallPoint(wall, drag.point, { x: Math.floor(drag.to.x), y: Math.floor(drag.to.y) })
      : drag.side !== undefined ? movedWallSide(wall, drag.side, by) : movedWall(wall, by)) };
  }
  if (item.kind === 'block' || item.kind === 'hole') {
    const by = { x: drag.to.x - drag.from.x, y: drag.to.y - drag.from.y };
    return { massing: withArea(massing, item.kind, draggedArea(massingArea(massing, item)!, by, drag.handle)) };
  }
  const at = wallEdgeAt(massing, drag.to, item.kind === 'window');
  return { massing: at ? withOpeningAt(massing, item, at) : massing };
}

const sameSpot = (a: Marker, b: Marker) => a.x === b.x && a.y === b.y && a.side === b.side && !a.halfStep === !b.halfStep;

/**
 * What the Window or Door tool does on a wall edge: selects the opening already there, or adds a window or the outside
 * end of the next unlinked door and selects it. Nothing when every door already has an outside end.
 */
export function placedOpening(building: Building, tool: 'window' | 'door', at: Marker, kit?: ArchitectureKit):
  { item: MassingItem; massing?: BuildingMassing } | undefined {
  const massing = building.massing!;
  if (sameSpot(massing.entrance, at)) return { item: { kind: 'entrance' } };
  const door = massing.doors?.find((entry) => sameSpot(entry, at));
  if (door) return { item: { kind: 'door', id: door.id } };
  const window = massing.windows?.find((entry) => sameSpot(entry, at));
  if (window) return { item: { kind: 'window', id: window.id } };
  // Doors lead out onto open ground, never onto a lower roof.
  const { dx, dy } = direction(at.side);
  if (tool === 'door' && exteriorTiles(massing).some(({ x, y }) => x === at.x + dx && y === at.y + dy)) return;
  const added = tool === 'window' ? withWindowAt(massing, at, kit) : withDoorAt(building, at);
  return added && { item: { kind: tool, id: added.id }, massing: added.massing };
}

/** Roof shapes offered for a block, by the value its picker uses. */
export const ROOF_CHOICES = [
  { value: 'flat', label: 'Flat', kind: 'flat' },
  { value: 'gable-x', label: 'Gable running east–west', kind: 'gable' },
  { value: 'gable-y', label: 'Gable running north–south', kind: 'gable' },
  { value: 'hip', label: 'Hip', kind: 'hip' },
  ...(['south', 'north', 'east', 'west'] as const).map((side) =>
    ({ value: `shed-${side}`, label: `Shed falling ${side}`, kind: 'shed' as const })),
] as const;

export const roofChoice = (roof: BlockRoof) =>
  roof.kind === 'gable' ? `gable-${roof.ridge}` : roof.kind === 'shed' ? `shed-${roof.side}` : roof.kind;

/** The roof for a picked shape, keeping the current rise, or a rise of one tile coming from a flat roof. */
export function roofFromChoice(roof: BlockRoof, value: string): BlockRoof {
  const rise = roof.kind === 'flat' ? 1 : roof.rise;
  const [kind, axis] = value.split('-');
  return kind === 'flat' ? { kind: 'flat' } : kind === 'hip' ? { kind: 'hip', rise }
    : kind === 'gable' ? { kind: 'gable', ridge: axis as 'x' | 'y', rise }
    : { kind: 'shed', side: axis as CompassSide, rise };
}
