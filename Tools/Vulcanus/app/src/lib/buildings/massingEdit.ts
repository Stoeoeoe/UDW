import type { BlockRoof, Building, BuildingArea, BuildingBlock, BuildingMassing, CompassSide } from '../../types/building';
import { exteriorTiles } from './exterior';
import { wallDirections } from './grid';

type Point = { x: number; y: number };
/** Something on the massing an author can select. */
export type MassingItem = { kind: 'block' | 'hole' | 'window'; id: string } | { kind: 'entrance' };
/** A window or the entrance: a tile and the side of it the opening faces. */
type Marker = Point & { side: CompassSide };

/** Share of a tile next to a wall edge that picks the opening on that edge. */
const EDGE_PICK = 0.3;

const direction = (side: CompassSide) => wallDirections.find((entry) => entry.side === side)!;
const inside = ({ x, y, width, depth }: BuildingArea, cell: Point) =>
  cell.x >= x && cell.x < x + width && cell.y >= y && cell.y < y + depth;

export function roofLabel(roof: BlockRoof) {
  if (roof.kind === 'flat') return 'flat';
  if (roof.kind === 'hip') return 'hip';
  if (roof.kind === 'shed') return `shed falling ${roof.side}`;
  return roof.ridge === 'x' ? 'gable east–west' : 'gable north–south';
}

/** The massing item under a point in tiles: an opening on the wall edge nearest it, then a hole, then a block. */
export function massingAt(massing: BuildingMassing, point: Point): MassingItem | null {
  const cell = { x: Math.floor(point.x), y: Math.floor(point.y) };
  const near = ({ x, y, side }: Marker) => {
    if (x !== cell.x || y !== cell.y) return false;
    const { dx, dy } = direction(side);
    const along = dx ? point.x - x : point.y - y;
    const toward = (dx || dy) > 0 ? along : 1 - along;
    return toward > 1 - EDGE_PICK;
  };
  const window = (massing.windows ?? []).find(near);
  if (window) return { kind: 'window', id: window.id };
  if (near(massing.entrance)) return { kind: 'entrance' };
  const hole = (massing.holes ?? []).find((area) => inside(area, cell));
  if (hole) return { kind: 'hole', id: hole.id };
  // The smallest block wins where blocks overlap, so a tower inside a hall stays reachable.
  const blocks = massing.blocks.filter((area) => inside(area, cell))
    .sort((a, b) => a.width * a.depth - b.width * b.depth);
  return blocks.length ? { kind: 'block', id: blocks[0].id } : null;
}


/**
 * Where a block's label goes: the middle of its largest part not covered by a smaller block, so overlapping blocks
 * label different places. `width` is that part's width in tiles.
 */
export function labelAnchor(massing: BuildingMassing, block: BuildingBlock) {
  const area = (entry: BuildingArea) => entry.width * entry.depth;
  const smaller = massing.blocks.filter((other) => other !== block && area(other) < area(block));
  const free = new Set<string>();
  for (let y = block.y; y < block.y + block.depth; y++)
    for (let x = block.x; x < block.x + block.width; x++)
      if (!smaller.some((other) => inside(other, { x, y }))) free.add(`${x},${y}`);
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
  if (!best.length) return { x: block.x + block.width / 2, y: block.y + block.depth / 2, width: block.width };
  const left = Math.min(...best.map(({ x }) => x));
  const right = Math.max(...best.map(({ x }) => x)) + 1;
  const top = Math.min(...best.map(({ y }) => y));
  const bottom = Math.max(...best.map(({ y }) => y)) + 1;
  return { x: (left + right) / 2, y: (top + bottom) / 2, width: right - left };
}

/** The first `prefix-n` not taken, counting from one more than the items already there. */
export function nextMassingId(prefix: string, taken: readonly { id: string }[]) {
  let index = taken.length + 1;
  while (taken.some(({ id }) => id === `${prefix}-${index}`)) index++;
  return `${prefix}-${index}`;
}

/** The building without the selected block, hole or window. The entrance and a last block cannot go. */
export function withoutMassingItem(building: Building, kind: string, item: string): Building | undefined {
  const massing = building.massing!;
  if (kind === 'block' && massing.blocks.length > 1)
    return { ...building, massing: { ...massing, blocks: massing.blocks.filter(({ id }) => id !== item) } };
  if (kind === 'hole')
    return { ...building, massing: { ...massing, holes: massing.holes!.filter(({ id }) => id !== item) } };
  if (kind === 'window')
    return { ...building, massing: { ...massing, windows: massing.windows!.filter(({ id }) => id !== item) } };
}

/** A copy of the first block beside the shell's east side, so it starts visible and separate. */
export function withNewBlock(building: Building): { building: Building; id: string } {
  const massing = building.massing!;
  const id = nextMassingId('block', massing.blocks);
  const [main] = massing.blocks;
  const east = Math.max(...exteriorTiles(massing).map(({ x }) => x)) + 1;
  const width = Math.max(1, Math.min(main.width, building.width - east));
  const block = { ...main, id, x: Math.min(east, building.width - width), width, widthRange: undefined };
  return { building: { ...building, massing: { ...massing, blocks: [...massing.blocks, block] } }, id };
}

/** A medium window on the first front tile not taken by the entrance or another window, if there is one. */
export function withNewWindow(building: Building): { building: Building; id: string } | undefined {
  const massing = building.massing!;
  const windows = massing.windows ?? [];
  const cells = exteriorTiles(massing);
  const cell = cells.find(({ x, y }) => !cells.some((other) => other.x === x && other.y === y + 1) &&
    (x !== massing.entrance.x || y !== massing.entrance.y) &&
    !windows.some((window) => window.x === x && window.y === y && window.side === 'south'));
  if (!cell) return;
  const id = nextMassingId('window', windows);
  return {
    building: { ...building, massing: { ...massing, windows: [...windows, { id, ...cell, side: 'south', size: 'medium', bottom: 1 }] } },
    id,
  };
}
