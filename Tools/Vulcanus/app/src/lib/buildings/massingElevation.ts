import type { BlockRoof, BuildingBlock, CompassSide, CompoundWall } from '../../types/building';
import { compoundWallCells } from './compoundWalls';

/** The front view looks north, west on the left. The side view looks west from the east, south on the left. */
export type ElevationView = 'front' | 'side';
/** What a point on the elevation grabs: a block's wall head, its roof's peak, or the block itself. */
export type ElevationHit = { id: string; handle: 'wall' | 'roof' | null };
type Point = { x: number; y: number };

/** Heights snap to quarter tiles. */
export const HEIGHT_STEP = 0.25;
/** How near, in tiles, a point must be to a wall head or roof peak to grab it. */
const HANDLE_PICK = 0.2;

export const snapHeight = (value: number) => Math.max(HEIGHT_STEP, Math.round(value / HEIGHT_STEP) * HEIGHT_STEP);

/** A block's run across the view, from the left, and how near the viewer its front face stands. */
export function elevationSpan(block: BuildingBlock, view: ElevationView, planDepth: number) {
  return view === 'front'
    ? { from: block.x, length: block.width, near: block.y + block.depth }
    : { from: planDepth - block.y - block.depth, length: block.depth, near: block.x + block.width };
}

/** Which way the roof falls across the view: toward the left or right, or not at all (a level top). */
function shedFall(side: CompassSide, view: ElevationView): -1 | 1 | 0 {
  if (view === 'front') return side === 'east' ? 1 : side === 'west' ? -1 : 0;
  return side === 'south' ? -1 : side === 'north' ? 1 : 0;
}

/** The roof's top above the wall head at `at` tiles along the block's run, as seen in the view. */
function roofAt(roof: BlockRoof, view: ElevationView, length: number, depth: number, at: number) {
  if (roof.kind === 'flat') return 0;
  if (roof.kind === 'shed') {
    const fall = shedFall(roof.side, view);
    return fall === 0 ? roof.rise : roof.rise * (fall > 0 ? 1 - at / length : at / length);
  }
  if (roof.kind === 'gable') {
    // A ridge across the view shows the roof's long side; one along the depth shows its gable end.
    const across = (roof.ridge === 'x') === (view === 'front');
    return across ? roof.rise : roof.rise * Math.min(at, length - at) / (length / 2);
  }
  const run = Math.min(length, depth) / 2;
  return roof.rise * Math.min(1, Math.min(at, length - at) / run);
}

/** The block's silhouette as a polygon in tiles from the ground: its walls up to `head`, then the roof. */
export function elevationOutline(block: BuildingBlock, view: ElevationView, planDepth: number, head: number): Point[] {
  const { from, length } = elevationSpan(block, view, planDepth);
  const depth = view === 'front' ? block.depth : block.width;
  const run = Math.min(length, depth) / 2;
  const breaks = [...new Set([0, run, length / 2, length - run, length].filter((at) => at >= 0 && at <= length))]
    .sort((a, b) => a - b);
  return [
    { x: from, y: 0 },
    ...breaks.map((at) => ({ x: from + at, y: head + roofAt(block.roof, view, length, depth, at) })),
    { x: from + length, y: 0 },
  ];
}

/** The top of a block's silhouette at a point along the view. */
function topAt(block: BuildingBlock, view: ElevationView, planDepth: number, head: number, x: number) {
  const { from, length } = elevationSpan(block, view, planDepth);
  return head + roofAt(block.roof, view, length, view === 'front' ? block.depth : block.width, x - from);
}

/**
 * The block and handle under a point, in tiles from the ground. The selected block wins, then the block nearest the
 * viewer. Within a block, the roof's peak and the wall head win over its body.
 */
export function elevationAt(
  blocks: readonly BuildingBlock[], heads: ReadonlyMap<string, number>, view: ElevationView, planDepth: number,
  point: Point, selected?: string,
): ElevationHit | null {
  const order = blocks
    .filter((block) => {
      const { from, length } = elevationSpan(block, view, planDepth);
      return point.x >= from && point.x <= from + length;
    })
    .sort((a, b) => Number(b.id === selected) - Number(a.id === selected) ||
      elevationSpan(b, view, planDepth).near - elevationSpan(a, view, planDepth).near);
  for (const block of order) {
    const head = heads.get(block.id)!;
    const top = topAt(block, view, planDepth, head, point.x);
    if (block.roof.kind !== 'flat' && Math.abs(point.y - head - block.roof.rise) < HANDLE_PICK &&
      Math.abs(point.y - top) < HANDLE_PICK) return { id: block.id, handle: 'roof' };
    if (Math.abs(point.y - head) < HANDLE_PICK) return { id: block.id, handle: 'wall' };
  }
  const inside = order.find((block) =>
    point.y >= 0 && point.y <= topAt(block, view, planDepth, heads.get(block.id)!, point.x));
  return inside ? { id: inside.id, handle: null } : null;
}

/** A block with its wall head or roof rise dragged up or down by `by` tiles, snapped to quarter tiles. */
export function withDraggedHeight(block: BuildingBlock, handle: 'wall' | 'roof', head: number, by: number): BuildingBlock {
  if (handle === 'wall') return { ...block, height: snapHeight(head + by) };
  if (block.roof.kind === 'flat') return block;
  return { ...block, roof: { ...block.roof, rise: snapHeight(block.roof.rise + by) } };
}

/** A free-standing wall's run across the view, from the left, and how near the viewer its front stands. */
export function wallElevationSpan(wall: CompoundWall, view: ElevationView, planDepth: number) {
  const cells = compoundWallCells(wall);
  const [west, east] = [Math.min(...cells.map(({ x }) => x)), Math.max(...cells.map(({ x }) => x)) + 1];
  const [north, south] = [Math.min(...cells.map(({ y }) => y)), Math.max(...cells.map(({ y }) => y)) + 1];
  return view === 'front'
    ? { from: west, length: east - west, near: south }
    : { from: planDepth - south, length: south - north, near: east };
}

/**
 * The wall under a point, in tiles from the ground, with `top` when the point is on its top: the wall nearest the
 * viewer, the selected one first.
 */
export function wallElevationAt(walls: readonly CompoundWall[], heights: ReadonlyMap<string, number>, view: ElevationView,
  planDepth: number, point: Point, selected?: string): { id: string; top: boolean } | null {
  const order = walls
    .filter((wall) => {
      const { from, length } = wallElevationSpan(wall, view, planDepth);
      return point.x >= from && point.x <= from + length && point.y >= 0 && point.y <= heights.get(wall.id)! + HANDLE_PICK;
    })
    .sort((a, b) => Number(b.id === selected) - Number(a.id === selected) ||
      wallElevationSpan(b, view, planDepth).near - wallElevationSpan(a, view, planDepth).near);
  const [wall] = order;
  return wall ? { id: wall.id, top: Math.abs(point.y - heights.get(wall.id)!) < HANDLE_PICK } : null;
}
