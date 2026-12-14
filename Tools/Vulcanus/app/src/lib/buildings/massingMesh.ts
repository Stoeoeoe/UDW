import type { BuildingBlock, BuildingMassing, CompassSide } from '../../types/building';
import { exteriorTiles, openingCentre, roofHeightAt } from './exterior';
import { wallDirections } from './grid';
import type { MassingItem } from './massingEdit';

type Point = { x: number; y: number };
type Vertex = [number, number, number];

/** One massing item's triangles, as x, height, y triples in tiles. */
export type MassingPart = { item: MassingItem; positions: number[] };

/** An exterior opening's face and the size of its art in tiles. */
export type OpeningFrame = Point & {
  kind: 'entrance' | 'door' | 'window'; id: string; side: CompassSide; halfStep?: boolean; bottom: number; width: number; height: number;
};

/** How far hole floors and opening marks stand off the surfaces they lie on, in tiles. */
const STANDOFF = 0.02;
const HALF = [0, 0.5];

/**
 * The massing as plain solids: each block its own solid over its tiles outside the holes, with its roof and walls down
 * to the ground, so overlapping blocks meet exactly where they cut into each other; holes as floor patches and openings
 * as marks the size of their art. `heads` holds each block's wall head in tiles. Roofs are sampled every half tile,
 * where every ridge and hip line of a block runs.
 */
export function massingMesh(massing: BuildingMassing, heads: ReadonlyMap<string, number>, openings: OpeningFrame[]) {
  const open = new Set(exteriorTiles(massing).map(({ x, y }) => `${x},${y}`));
  const parts = new Map<string, MassingPart>();
  const triangles = (item: MassingItem, ...vertices: Vertex[]) => {
    const id = item.kind === 'entrance' ? 'entrance' : `${item.kind}:${item.id}`;
    if (!parts.has(id)) parts.set(id, { item, positions: [] });
    parts.get(id)!.positions.push(...vertices.flat());
  };
  // A quad turned to face `outward`.
  const quad = (item: MassingItem, corners: Vertex[], outward: Vertex) => {
    const [a, b, c] = corners;
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const [p, q, r, s] = normal[0] * outward[0] + normal[1] * outward[1] + normal[2] * outward[2] < 0
      ? [...corners].reverse() : corners;
    triangles(item, p, q, r, p, r, s);
  };

  for (const block of massing.blocks) {
    const item: MassingItem = { kind: 'block', id: block.id };
    const head = heads.get(block.id)!;
    const roof = (x: number, y: number): Vertex => [x, roofHeightAt(block, head, { x, y }), y];
    const owns = (x: number, y: number) => x >= block.x && x < block.x + block.width && y >= block.y && y < block.y + block.depth
      && open.has(`${x},${y}`);
    for (let ty = block.y; ty < block.y + block.depth; ty++) for (let tx = block.x; tx < block.x + block.width; tx++) {
      if (!owns(tx, ty)) continue;
      for (const dy of HALF) for (const dx of HALF) {
        const [x, y] = [tx + dx, ty + dy];
        const [a, b, c, d] = [roof(x, y), roof(x + 0.5, y), roof(x + 0.5, y + 0.5), roof(x, y + 0.5)];
        const middle = roof(x + 0.25, y + 0.25)[1];
        // Split along the diagonal that meets the roof in the middle, so hips stay sharp.
        if (Math.abs((a[1] + c[1]) / 2 - middle) <= Math.abs((b[1] + d[1]) / 2 - middle)) triangles(item, a, d, c, a, c, b);
        else triangles(item, a, d, b, b, d, c);
      }
      for (const { dx, dy } of wallDirections) {
        if (owns(tx + dx, ty + dy)) continue;
        const edge = (along: number): Point => dx
          ? { x: tx + (dx > 0 ? 1 : 0), y: ty + along }
          : { x: tx + along, y: ty + (dy > 0 ? 1 : 0) };
        for (const from of HALF) {
          const [start, end] = [edge(from), edge(from + 0.5)];
          quad(item, [[start.x, 0, start.y], [end.x, 0, end.y], roof(end.x, end.y), roof(start.x, start.y)], [dx, 0, dy]);
        }
      }
    }
  }

  for (const hole of massing.holes ?? []) {
    const corner = (x: number, y: number): Vertex => [x, STANDOFF, y];
    quad({ kind: 'hole', id: hole.id }, [
      corner(hole.x, hole.y), corner(hole.x + hole.width, hole.y),
      corner(hole.x + hole.width, hole.y + hole.depth), corner(hole.x, hole.y + hole.depth),
    ], [0, 1, 0]);
  }

  for (const opening of openings) {
    if (!opening.width) continue;
    const { dx, dy } = wallDirections.find(({ side }) => side === opening.side)!;
    const across = (offset: number): Point => dx
      ? { x: opening.x + (dx > 0 ? 1 : 0) + dx * STANDOFF, y: openingCentre(opening) + offset }
      : { x: openingCentre(opening) + offset, y: opening.y + (dy > 0 ? 1 : 0) + dy * STANDOFF };
    const [left, right] = [across(-opening.width / 2), across(opening.width / 2)];
    const [low, high] = [opening.bottom, opening.bottom + opening.height];
    const item: MassingItem = opening.kind === 'entrance' ? { kind: 'entrance' } : { kind: opening.kind, id: opening.id };
    quad(item, [[left.x, low, left.y], [right.x, low, right.y], [right.x, high, right.y], [left.x, high, left.y]], [dx, 0, dy]);
  }
  return [...parts.values()];
}

/**
 * Where a block's height handles stand, as x, height, y in tiles: its wall head at the middle of its south eave, and
 * the top of its roof over the middle of its ridge, or of the high edge of a lean-to. A flat roof has no peak.
 */
export function blockHandles(block: BuildingBlock, head: number): { wall: Vertex; roof?: Vertex } {
  const [cx, cy] = [block.x + block.width / 2, block.y + block.depth / 2];
  const wall: Vertex = [cx, head, block.y + block.depth];
  const { roof } = block;
  if (roof.kind === 'flat') return { wall };
  const top = head + roof.rise;
  if (roof.kind !== 'shed') return { wall, roof: [cx, top, cy] };
  const high: Record<CompassSide, Vertex> = {
    south: [cx, top, block.y], north: [cx, top, block.y + block.depth],
    east: [block.x, top, cy], west: [block.x + block.width, top, cy],
  };
  return { wall, roof: high[roof.side] };
}
