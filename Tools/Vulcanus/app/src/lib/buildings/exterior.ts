import type { Building, BuildingArea, BuildingBlock, BuildingMassing, CompassSide, WindowSize } from '../../types/building';
import type { ArchitectureKit, ShellPiece } from './architectureKit';
import { ROOF_PROP_CLEARANCE, windowArt } from './architectureKit';
import { insideArea, wallDirections } from './grid';
import { planSize } from './plan';
import { layoutWallAdornments } from './wallAdornments';
import { randomStream } from '../islandGeography';

type Cell = { x: number; y: number };
/** A roof plane over a tile, with its block's wall head and the heights where its upper storeys' floors start. */
type Plane = { x: number; y: number; offset: number; eave: number; girts: number[]; hipRunPerRise?: number };
type Tile = Cell & { planes: Plane[][] };

const epsilon = 1e-7;
const key = (x: number, y: number) => `${x},${y}`;
const value = (plane: Plane, point: Cell) => plane.x * point.x + plane.y * point.y + plane.offset;
const ground: Plane = { x: 0, y: 0, offset: 0, eave: 0, girts: [] };

/** The wall head of a block: its own height, or one kit storey per storey with a slab between storeys. */
export function blockHeight({ storeys, height }: BuildingBlock, kit: ArchitectureKit) {
  if (height !== undefined) return height;
  const [wall, slab] = storeyHeights(kit);
  return storeys * wall + (storeys - 1) * slab;
}

const storeyHeights = (kit: ArchitectureKit) =>
  ['exterior_wall', 'floor_slab'].map((piece) => kit.geometry.find(({ id }) => id === piece)!.sizeTiles[1]);

function slopes(block: BuildingBlock, kit: ArchitectureKit): Plane[] {
  const height = blockHeight(block, kit);
  const [wall, slab] = storeyHeights(kit);
  // Each upper storey's floor slab starts at the head of the storey below.
  const girts = Array.from({ length: block.storeys - 1 }, (_, i) => (i + 1) * wall + i * slab).filter((top) => top < height);
  return roofPlanes(block, height).map((plane) => ({ ...plane, eave: height, girts }));
}

function roofPlanes({ x, y, width, depth, roof }: BuildingBlock, height: number): Omit<Plane, 'eave' | 'girts'>[] {
  if (roof.kind === 'flat') return [{ x: 0, y: 0, offset: height }];
  if (roof.kind === 'shed') {
    // The roof falls from the opposite wall to the eave on `side`.
    const { dx, dy } = wallDirections.find(({ side }) => side === roof.side)!;
    const fall = roof.rise / (dx ? width : depth);
    const eave = dx > 0 ? x + width : dx < 0 ? x : dy > 0 ? y + depth : y;
    return [{ x: -dx * fall, y: -dy * fall, offset: height + (dx + dy) * fall * eave }];
  }
  const dx = 2 * roof.rise / width;
  const dy = 2 * roof.rise / depth;
  const east = [
    { x: dx, y: 0, offset: height - x * dx },
    { x: -dx, y: 0, offset: height + (x + width) * dx },
  ];
  const south = [
    { x: 0, y: dy, offset: height - y * dy },
    { x: 0, y: -dy, offset: height + (y + depth) * dy },
  ];
  if (roof.kind === 'gable') return roof.ridge === 'x' ? south : east;
  // A hip's shorter run sets the pitch, leaving a level ridge along the long axis.
  const pitch = Math.max(dx, dy);
  const hip = { hipRunPerRise: 1 / pitch };
  return [
    { x: pitch, y: 0, offset: height - x * pitch, ...hip },
    { x: -pitch, y: 0, offset: height + (x + width) * pitch, ...hip },
    { x: 0, y: pitch, offset: height - y * pitch, ...hip },
    { x: 0, y: -pitch, offset: height + (y + depth) * pitch, ...hip },
  ];
}

/** The height of a block's roof over a point in tiles, given its wall head: the lowest of its roof planes there. */
export function roofHeightAt(block: BuildingBlock, head: number, point: Cell) {
  return Math.min(...roofPlanes(block, head).map((plane) => value({ ...plane, eave: 0, girts: [] }, point)));
}

const inHole = ({ holes = [] }: BuildingMassing, x: number, y: number) => holes.some((hole) => insideArea(hole, x, y));

function cells(massing: BuildingMassing) {
  const tiles = new Map<string, Cell>();
  for (const { x: left, y: top, width, depth } of massing.blocks)
    for (let y = top; y < top + depth; y++)
      for (let x = left; x < left + width; x++)
        if (!inHole(massing, x, y)) tiles.set(key(x, y), { x, y });
  return tiles;
}

function columns(massing: BuildingMassing, kit: ArchitectureKit) {
  const tiles = new Map<string, Tile>();
  for (const block of massing.blocks) {
    const planes = slopes(block, kit);
    for (let y = block.y; y < block.y + block.depth; y++) {
      for (let x = block.x; x < block.x + block.width; x++) {
        if (inHole(massing, x, y)) continue;
        const id = key(x, y);
        const existing = tiles.get(id);
        if (existing) existing.planes.push(planes);
        else tiles.set(id, { x, y, planes: [planes] });
      }
    }
  }
  return tiles;
}

export const exteriorTiles = (massing: BuildingMassing): Cell[] => [...cells(massing).values()];

/** The door stands on a stone step one floor slab high, rounded to whole art pixels. */
function stepRiser(kit: ArchitectureKit) {
  const { pieces, facade } = kit.appearance;
  if (!facade.stepDepthPixels || !kit.materials.some(({ id }) => id === pieces.foundation)) return 0;
  const slab = kit.geometry.find(({ id }) => id === 'floor_slab')!.sizeTiles[1];
  return Math.round(slab * kit.pixelsPerTile) / kit.pixelsPerTile;
}

/** Every exterior opening. Doors stand on the step; only the entrance carries the entrance adornments. */
type ExteriorOpening = { id: string; x: number; y: number; side: CompassSide; bottom: number } &
  ({ size: WindowSize } | { entrance?: true });
const openingsOf = ({ entrance, doors = [], windows = [] }: BuildingMassing, kit?: ArchitectureKit): ExteriorOpening[] => {
  const bottom = kit ? stepRiser(kit) : 0;
  return [{ ...entrance, bottom, entrance: true }, ...doors.map((door) => ({ ...door, bottom })), ...windows];
};

function openingArt(kit: ArchitectureKit, opening: ReturnType<typeof openingsOf>[number]) {
  return 'size' in opening ? windowArt(kit, opening.size) :
    kit.sprites.find(({ id, placement }) => id === kit.appearance.pieces.door && placement === 'wall');
}

/** Each exterior opening's face and the size of its art in tiles, without art when the kit has none for it. */
export function exteriorOpeningFrames(massing: BuildingMassing, kit: ArchitectureKit) {
  return openingsOf(massing, kit).map((opening) => {
    const [width, height] = openingArt(kit, opening)?.pixels ?? [0, 0];
    const kind = 'size' in opening ? 'window' as const : 'entrance' in opening ? 'entrance' as const : 'door' as const;
    return { ...opening, kind, width: width / kit.pixelsPerTile, height: height / kit.pixelsPerTile };
  });
}

export function exteriorProblems(building: Building, kit?: ArchitectureKit): string[] {
  const { massing, floors } = building;
  if (!massing) return [];
  const { blocks, holes = [], entrance } = massing;
  if (!blocks.length) return ['Add at least one block.'];
  const tileAligned = ({ x, y, width, depth }: BuildingArea) =>
    [x, y, width, depth].every(Number.isInteger) && x >= 0 && y >= 0 && width >= 1 && depth >= 1;
  if (blocks.some((block) => !tileAligned(block) || !Number.isInteger(block.storeys) || block.storeys < 1 ||
    (block.height !== undefined && !(Number.isFinite(block.height) && block.height > 0)) ||
    (block.roof.kind !== 'flat' && !(Number.isFinite(block.roof.rise) && block.roof.rise > 0))))
    return ['Blocks need tile-aligned footprints, at least one storey, a positive wall height, and a rise on pitched roofs.'];
  if (!holes.every(tileAligned)) return ['Holes need tile-aligned footprints.'];

  const problems: string[] = [];
  const kinds = kit?.appearance.roof.kinds;
  for (const { id, roof } of blocks)
    if (kinds && !kinds.includes(roof.kind)) problems.push(`The kit does not build ${roof.kind} roofs, as on block ${id}.`);
  const tiles = cells(massing);
  if (!tiles.size) return ['The holes leave no part of the blocks standing.'];
  const plan = floors[0]?.footprint ?? [];
  const size = planSize(building);
  const interiorTileCount = Array.from({ length: size.depth }, (_, y) =>
    Array.from({ length: size.width }, (_, x) => plan.some((area) => insideArea(area, x, y))).filter(Boolean).length,
  ).reduce((sum, width) => sum + width, 0);
  if (tiles.size >= interiorTileCount) problems.push('The compact exterior must occupy fewer tiles than the interior.');
  if (blocks.length + holes.length !== new Set([...blocks, ...holes].map(({ id }) => id)).size)
    problems.push('Block and hole IDs must be unique.');
  for (const { id, width, widthRange } of blocks) {
    if (widthRange && (!widthRange.every(Number.isInteger) || widthRange[0] < 1 ||
      widthRange[0] > width || widthRange[1] < width))
      problems.push(`The width range for ${id} must include its current width.`);
  }
  if (!floors[0]?.openings.some(({ id, kind }) => id === entrance.id && kind === 'door'))
    problems.push(`Link the exterior entrance to the ground floor door ${entrance.id}.`);
  for (const door of massing.doors ?? [])
    if (!floors[0]?.openings.some(({ id, kind }) => id === door.id && kind === 'door'))
      problems.push(`Link the exterior door ${door.id} to a ground floor door with the same ID.`);
  const occupied = new Map<string, [number, number][]>();
  const openings = openingsOf(massing, kit);
  const planes = kit && columns(massing, kit);
  if (openings.length !== new Set(openings.map(({ id }) => id)).size)
    problems.push('Exterior opening IDs must be unique.');
  for (const opening of openings) {
    const { dx, dy } = wallDirections.find(({ side }) => side === opening.side)!;
    const tile = tiles.get(key(opening.x, opening.y));
    const face = `${opening.x},${opening.y},${opening.side}`;
    if (!tile || tiles.has(key(opening.x + dx, opening.y + dy)))
      problems.push(`Exterior opening ${opening.id} must face an open tile.`);
    else if (!Number.isFinite(opening.bottom) || opening.bottom < 0)
      problems.push(`Exterior opening ${opening.id} needs a nonnegative base height.`);
    else if (kit && planes) {
      const sprite = openingArt(kit, opening);
      if (!sprite) {
        problems.push(`Exterior opening ${opening.id} needs a matching wall sprite in the kit.`);
        continue;
      }
      const top = opening.bottom + (sprite.pixels[1] - 1) / kit.pixelsPerTile;
      const start = { x: opening.x + Number(dx > 0), y: opening.y + Number(dy > 0) };
      const end = { x: start.x + Math.abs(dy), y: start.y + Math.abs(dx) };
      const { planes: roofs } = planes.get(key(opening.x, opening.y))!;
      if ([start, end].some((point) => top > value(exposed(roofs, point), point)))
        problems.push(`Exterior opening ${opening.id} does not fit under the roof.`);
      const intervals = occupied.get(face) ?? [];
      if (intervals.some(([lo, hi]) => opening.bottom < hi && top > lo))
        problems.push(`Exterior openings overlap at (${opening.x}, ${opening.y}).`);
      occupied.set(face, [...intervals, [opening.bottom, top]]);
    }
  }
  const first = tiles.values().next().value!;
  const reached = new Set([key(first.x, first.y)]);
  const todo = [first];
  for (let i = 0; i < todo.length; i++) {
    const { x, y } = todo[i];
    for (const { dx, dy } of wallDirections) {
      const id = key(x + dx, y + dy);
      const next = tiles.get(id);
      if (next && !reached.has(id)) {
        reached.add(id);
        todo.push(next);
      }
    }
  }
  if (reached.size !== tiles.size) problems.push('Blocks must share a wall or overlap, and holes must not split them.');
  return problems;
}

/** A block lies below all its roof planes. Overlapping blocks meet at the uppermost roof. */
function exposed(groups: Plane[][], point: Cell): Plane {
  let upper = ground;
  for (const planes of groups) {
    const lower = planes.reduce((a, b) => value(a, point) <= value(b, point) ? a : b);
    if (value(lower, point) > value(upper, point)) upper = lower;
  }
  return upper;
}

const mix = (a: Cell, b: Cell, t: number) => ({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });

function split(points: Cell[], distance: (point: Cell) => number): Cell[][] {
  const distances = points.map(distance);
  if (!distances.some((d) => d < -epsilon) || !distances.some((d) => d > epsilon)) return [points];
  const low: Cell[] = [];
  const high: Cell[] = [];
  points.forEach((point, i) => {
    const next = (i + 1) % points.length;
    const from = distances[i];
    const to = distances[next];
    if (from <= epsilon) low.push(point);
    if (from >= -epsilon) high.push(point);
    if ((from < -epsilon && to > epsilon) || (from > epsilon && to < -epsilon)) {
      const intersection = mix(point, points[next], from / (from - to));
      low.push(intersection);
      high.push(intersection);
    }
  });
  return [low, high];
}

function planeCrossings(planes: Plane[]) {
  return planes.flatMap((a, i) => planes.slice(i + 1).map((b) => (point: Cell) => value(a, point) - value(b, point)));
}

type Surface = NonNullable<ShellPiece['surface']>;
type Vertex = [x: number, height: number, z: number];

function append(surface: Surface, polygon: Vertex[], uv: (v: Vertex) => [number, number]) {
  for (let i = 1; i < polygon.length - 1; i++) {
    for (const vertex of [polygon[0], polygon[i], polygon[i + 1]]) {
      surface.vertices.push(...vertex);
      surface.tiles.push(...uv(vertex));
    }
  }
}

/** Which edges of a trim member carry its material's drawn border. */
type Edges = { left?: boolean; right?: boolean; bottom?: boolean; top?: boolean };
/** A trim member's extent in art pixels, across (s) and up (t) as `place` measures them. */
type Extent = { s: [number, number]; t: [number, number] };
type Ring = { border: number; tile: [number, number] };

/** The border ring and repeating tile of a bordered material, in pixels. */
function ringOf(kit: ArchitectureKit, material: string): Ring | undefined {
  const asset = kit.materials.find(({ id }) => id === material);
  if (!asset?.borderPixels) return;
  return { border: asset.borderPixels, tile: asset.repeatTiles.map((tiles) => tiles * kit.pixelsPerTile) as [number, number] };
}

/**
 * Lay a bordered material on one face of a trim member as a 9-slice, into a `texels` surface. `place` gives each
 * vertex's (s, t) in art pixels. The image's ring meets the member's `edges`; between them its inner tile repeats,
 * aligned to the pixel grid so neighbouring faces continue each other. The face is cut at the border lines and at every
 * repeat, so no piece wraps the image.
 */
function appendSliced(surface: Surface, polygon: Vertex[], place: (vertex: Vertex) => [number, number], extent: Extent,
  edges: Edges, { border, tile: [width, height] }: Ring, grain = false) {
  type Point = { s: number; t: number; vertex: Vertex };
  const points = polygon.map((vertex): Point => { const [s, t] = place(vertex); return { s, t, vertex }; });
  const cut = (pieces: Point[][], line: number, axis: 's' | 't') => pieces.flatMap((piece) => {
    const distances = piece.map((point) => point[axis] - line);
    if (!distances.some((d) => d < -epsilon) || !distances.some((d) => d > epsilon)) return [piece];
    const low: Point[] = [];
    const high: Point[] = [];
    piece.forEach((point, i) => {
      const next = piece[(i + 1) % piece.length];
      const [from, to] = [distances[i], distances[(i + 1) % piece.length]];
      if (from <= epsilon) low.push(point);
      if (from >= -epsilon) high.push(point);
      if ((from < -epsilon && to > epsilon) || (from > epsilon && to < -epsilon)) {
        const f = from / (from - to);
        const vertex = point.vertex.map((value, k) => value + f * (next.vertex[k] - value)) as Vertex;
        const crossing = { s: point.s + f * (next.s - point.s), t: point.t + f * (next.t - point.t), vertex };
        low.push(crossing);
        high.push(crossing);
      }
    });
    return [low, high].filter((part) => part.length > 2);
  });
  const lines = (axis: 's' | 't', [from, to]: [number, number], start: boolean | undefined, end: boolean | undefined,
    period: number) => {
    const values = points.map((point) => point[axis]);
    const [min, max] = [Math.min(...values), Math.max(...values)];
    const result = [...(start ? [from + border] : []), ...(end ? [to - border] : [])];
    for (let line = Math.ceil(min / period) * period; line < max; line += period) result.push(line);
    return result;
  };
  let pieces = [points];
  for (const line of lines('s', extent.s, edges.left, edges.right, width)) pieces = cut(pieces, line, 's');
  for (const line of lines('t', extent.t, edges.bottom, edges.top, height)) pieces = cut(pieces, line, 't');
  for (const piece of pieces) {
    const middle = (axis: 's' | 't') => piece.reduce((sum, point) => sum + point[axis], 0) / piece.length;
    // Each piece takes its texels from the ring at a bordered edge, otherwise from one repeat of the inner tile.
    const texel = (value: number, center: number, [from, to]: [number, number], start: boolean | undefined,
      end: boolean | undefined, period: number) => {
      if (start && center < from + border) return value - from;
      if (end && center > to - border) return border + period + value - (to - border);
      return border + value - Math.floor(center / period) * period;
    };
    const s = middle('s');
    const t = middle('t');
    // With `grain`, the inside samples one texel column along the member, so a sloping board shows no stray steps.
    const column = border + Math.floor(0.4 * width) + 0.5;
    const across = (point: Point) => grain && !(edges.left && s < extent.s[0] + border) &&
      !(edges.right && s > extent.s[1] - border) ? column : texel(point.s, s, extent.s, edges.left, edges.right, width);
    append(surface, piece.map(({ vertex }) => vertex), (vertex) => {
      const point = piece.find((entry) => entry.vertex === vertex)!;
      return [across(point), texel(point.t, t, extent.t, edges.bottom, edges.top, height)];
    });
  }
}

type Vector = [number, number, number];
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * A bordered trim box: from its bottom-centre `base`, `length` along `along` (starting at `start` in the member's own
 * run), `height` along `up` and `thickness` either side of `base` along `out`, the unit direction it faces. Its front
 * and top are mapped as the game camera sees a beam: the front's bottom and the top's back edge are the member's edges.
 */
function appendTrimBox(surface: Surface, ring: Ring, pixelsPerTile: number, base: Vector, along: Vector, up: Vector,
  out: Vector, [length, height, thickness]: Vector, start: number, edges: Edges, grain = false) {
  const point = (a: number, u: number, o: number): Vertex =>
    [0, 1, 2].map((k) => base[k] + a * along[k] + u * up[k] + o * out[k]) as Vertex;
  const place = (vertex: Vertex): [number, number] => {
    const offset = vertex.map((value, k) => value - base[k]) as Vector;
    const front = dot(offset, out) + thickness / 2;
    return [(start + dot(offset, along) + length / 2) * pixelsPerTile, (dot(offset, up) - front) * pixelsPerTile];
  };
  const extent: Extent = { s: [start * pixelsPerTile, (start + length) * pixelsPerTile],
    t: [-thickness * pixelsPerTile, height * pixelsPerTile] };
  const [a0, a1, o0, o1] = [-length / 2, length / 2, -thickness / 2, thickness / 2];
  const faces: Vertex[][] = [
    [point(a0, 0, o1), point(a1, 0, o1), point(a1, height, o1), point(a0, height, o1)],
    [point(a0, height, o1), point(a1, height, o1), point(a1, height, o0), point(a0, height, o0)],
    [point(a0, 0, o0), point(a1, 0, o0), point(a1, 0, o1), point(a0, 0, o1)],
    [point(a1, 0, o0), point(a0, 0, o0), point(a0, height, o0), point(a1, height, o0)],
    [point(a0, 0, o0), point(a0, 0, o1), point(a0, height, o1), point(a0, height, o0)],
    [point(a1, 0, o1), point(a1, 0, o0), point(a1, height, o0), point(a1, height, o1)],
  ];
  for (const face of faces) appendSliced(surface, face, place, extent, edges, ring, grain);
}

/**
 * The upper half of a bordered log of `radius` round its axis at `base`, `length` along `along`, as `sides` flat faces,
 * so the light gives it a few crisp tones. Its surface is unrolled round the curve, so the border runs along both long
 * edges. Each end is rounded off like a dome, its sides stopping short of its crown, and outlined round its curve.
 */
function appendHalfLog(surface: Surface, ring: Ring, pixelsPerTile: number, base: Vector, along: Vector, up: Vector,
  out: Vector, length: number, radius: number, sides: number) {
  const point = (a: number, angle: number): Vertex =>
    [0, 1, 2].map((k) => base[k] + a * along[k] + radius * (Math.cos(angle) * out[k] + Math.sin(angle) * up[k])) as Vertex;
  const angles = Array.from({ length: sides + 1 }, (_, i) => (Math.PI * i) / sides);
  // How far each line along the log reaches: the crown to the end, the sides a radius short of it.
  const reach = (index: number) => length / 2 - radius * (1 - Math.sin(angles[index]));
  const places = new Map<Vertex, [number, number]>();
  const at = (end: -1 | 1, index: number) => {
    const a = end * reach(index);
    const vertex = point(a, angles[index]);
    places.set(vertex, [(a + length / 2) * pixelsPerTile, radius * angles[index] * pixelsPerTile]);
    return vertex;
  };
  const extent: Extent = { s: [0, length * pixelsPerTile], t: [0, Math.PI * radius * pixelsPerTile] };
  for (let i = 0; i < sides; i++)
    appendSliced(surface, [at(-1, i), at(1, i), at(1, i + 1), at(-1, i + 1)], (vertex) => places.get(vertex)!,
      extent, { bottom: true, top: true }, ring);
  // Each end in its own coordinates: across the log and up it, outlined round its curve but not along the ridge.
  const across = (vertex: Vertex): [number, number] => {
    const offset = vertex.map((value, k) => value - base[k]) as Vector;
    return [(dot(offset, out) + radius) * pixelsPerTile, dot(offset, up) * pixelsPerTile];
  };
  const end: Extent = { s: [0, 2 * radius * pixelsPerTile], t: [0, radius * pixelsPerTile] };
  for (const side of [-1, 1] as const) {
    const face = angles.map((angle, index) => point(side * reach(index), angle));
    appendSliced(surface, side < 0 ? face.reverse() : face, across, end, { left: true, right: true, top: true }, ring);
  }
}

export function assembleExterior(building: Building, kit: ArchitectureKit): ShellPiece[] {
  const massing = building.massing!;
  const tiles = columns(massing, kit);
  const depth = Math.max(...massing.blocks.map((area) => area.y + area.depth));
  const roof: Surface = { vertices: [], tiles: [] };
  const deck: Surface = { vertices: [], tiles: [] };
  const wall: Surface = { vertices: [], tiles: [] };
  const gable: Surface = { vertices: [], tiles: [] };
  const { pieces, facade, shadows, roof: look } = kit.appearance;
  const roofMaterial = building.roof.material || pieces.roofMaterial;
  const shade = randomStream(0, `${building.id}/roof-shade`)() * look.shadeVariation / 100;
  const channel = Math.round(255 * (1 - shade)).toString(16).padStart(2, '0');
  const roofTint = `#${channel.repeat(3)}`;
  const baseRing = ringOf(kit, pieces.foundation);
  const base: Surface = { vertices: [], tiles: [], ...(baseRing && { texels: true as const }) };
  const frameRing = ringOf(kit, pieces.frame);
  const beam: Surface = { vertices: [], tiles: [], ...(frameRing && { texels: true as const }) };
  const posts: Surface = { vertices: [], tiles: [], ...(frameRing && { texels: true as const }) };
  const trimRing = ringOf(kit, pieces.trim);
  const flashing: Surface = { vertices: [], tiles: [], texels: true };
  const details: ShellPiece[] = [];
  const pixel = 1 / kit.pixelsPerTile;
  const postWidth = pieces.frame ? Math.min(0.5, facade.postPixels * pixel) : 0;
  const [, slab] = storeyHeights(kit);
  const openings = openingsOf(massing, kit).map((opening) => {
    const art = openingArt(kit, opening)!;
    return { ...opening, art, door: !('size' in opening), width: Math.min(1 - 2 * pixel, (art.pixels[0] - 2) * pixel),
      head: opening.bottom + (art.pixels[1] - 1) * pixel };
  });
  for (const { x, y, planes } of tiles.values()) {
    const corners = [{ x, y }, { x, y: y + 1 }, { x: x + 1, y: y + 1 }, { x: x + 1, y }];
    const overhangs = roofOverhangs(tiles, tiles.get(key(x, y))!, look.overhang);
    const patches = planeCrossings(planes.flat()).reduce(
      (regions, crossing) => regions.flatMap((region) => split(region, crossing)), [corners, ...overhangs],
    );
    for (const patch of patches) {
      const center = patch.reduce((a, b) => ({ x: a.x + b.x / patch.length, y: a.y + b.y / patch.length }), { x: 0, y: 0 });
      const plane = exposed(planes, center);
      const sideSlope = Math.abs(plane.x) > Math.abs(plane.y);
      const outside = center.x < x || center.x > x + 1 || center.y < y || center.y > y + 1;
      if (outside && !plane.x && !plane.y) continue;
      if (!plane.x && !plane.y) {
        append(deck, patch.map((p) => [p.x, plane.offset, p.y - depth]), ([x, , z]) => [x, -z]);
        continue;
      }
      // Courses run up the slope as the game camera sees it. Every hip slope uses that rule, so the courses on both
      // sides of each hip line meet.
      // On a gable's side slope the tiles run down the slope, so their rows meet the other slope's in a chevron at
      // the ridge: across the rows is north to south, along them the run towards the ridge.
      append(roof, patch.map((p) => [p.x, value(plane, p), p.y - depth]), ([x, h, z]) =>
        sideSlope && !plane.hipRunPerRise ? [z, h / Math.abs(plane.x)] : [x, h - z]);
    }

    for (const { side, dx, dy, turn } of wallDirections) {
      const neighbour = tiles.get(key(x + dx, y + dy));
      const other = neighbour?.planes ?? [];
      const a = { x: x + (dx > 0 ? 1 : 0), y: y + (dy > 0 ? 1 : 0) };
      const b = { x: a.x + Math.abs(dy), y: a.y + Math.abs(dx) };
      const breaks = new Set([0, 1]);
      // At a turn, the two quadrants beyond the end of the wall are either both
      // occupied (an inside corner) or both empty (an outside corner).
      const cornerHeights = (point: Cell, end: number) => {
        const tx = x + end * Math.abs(dy);
        const ty = y + end * Math.abs(dx);
        const at = (column: Tile | undefined) => value(exposed(column?.planes ?? [], point), point);
        const adjacent = at(tiles.get(key(tx, ty)));
        const diagonal = at(tiles.get(key(tx + dx, ty + dy)));
        return { insideTop: Math.min(adjacent, diagonal), outsideBase: Math.max(adjacent, diagonal) };
      };
      const endCorners = postWidth ? [cornerHeights(a, -1), cornerHeights(b, 1)] : undefined;
      if (endCorners) breaks.add(postWidth).add(1 - postWidth);
      for (const crossing of planeCrossings([...planes.flat(), ...other.flat()])) {
        const start = crossing(a);
        const end = crossing(b);
        if (start * end < -epsilon * epsilon) breaks.add(start / (start - end));
      }
      // A beam or the plinth ends at a tile edge unless the same wall face runs on into the next tile.
      const runsOn = (end: -1 | 1) => {
        const next = tiles.get(key(x + end * Math.abs(dy), y + end * Math.abs(dx)));
        return Boolean(next && dropsAway(tiles, next, dx, dy));
      };
      // Trim is mapped as the game camera sees it: across the face, and up it less how far it stands out.
      const place = ([vx, h, vz]: Vertex): [number, number] => {
        const along = dx ? vz + depth : vx;
        const out = dx ? dx * (vx - a.x) : dy * (vz + depth - a.y);
        return [along * kit.pixelsPerTile, (h - out) * kit.pixelsPerTile];
      };
      const gaps = openings.filter((opening) => opening.x === x && opening.y === y && opening.side === side)
        .sort((left, right) => left.bottom - right.bottom);
      for (const { width } of gaps) breaks.add(0.5 - width / 2).add(0.5 + width / 2);

      const cuts = [...breaks].sort((a, b) => a - b);
      for (let i = 1; i < cuts.length; i++) {
        const left = mix(a, b, cuts[i - 1]);
        const right = mix(a, b, cuts[i]);
        const center = mix(left, right, 0.5);
        const upper = exposed(planes, center);
        const lower = exposed(other, center);
        if (value(upper, center) <= value(lower, center) + epsilon) continue;
        // Where a wall stands on a lower roof, a stone flashing covers the joint, so the tiles it cuts don't show.
        if (neighbour && trimRing && look.copingPixels) {
          const band = look.copingPixels * pixel;
          const [from, to] = [left, right].map((p): Vector => [p.x, value(lower, p), p.y - depth]);
          const run = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
          const along = to.map((value, k) => (value - from[k]) / run) as Vector;
          const up = [-along[1] * along[0], 1 - along[1] * along[1], -along[1] * along[2]] as Vector;
          const lift = Math.hypot(...up);
          // Sunk by its own thickness, so it still meets a roof that falls away from the wall.
          const base = [0, 1, 2].map((k) => (from[k] + to[k]) / 2 + (k === 1 ? -band : 0) +
            (k === 0 ? dx : k === 2 ? dy : 0) * band / 2) as Vector;
          appendTrimBox(flashing, trimRing, kit.pixelsPerTile, base, along, up.map((value) => value / lift) as Vector,
            [dx, 0, dy], [run, 2 * band, band], dx ? left.y : left.x, {
              bottom: true, top: true, left: cuts[i - 1] === 0 && !runsOn(-1), right: cuts[i] === 1 && !runsOn(1),
            }, true);
        }
        const panel = (surface: Surface, from: number, to: number, projection = 0, wrap = 0, edges: Edges = {}) => {
          if (from >= to) return;
          const heights = (p: Cell) => {
            const low = Math.max(value(lower, p), from);
            return [low, Math.max(low, Math.min(value(upper, p), to))];
          };
          const back = [left, right].map(heights);
          if (back.every(([lo, hi]) => hi - lo < epsilon)) return;
          const quad = ([l, r]: Cell[], [[l0, l1], [r0, r1]]: number[][]): Vertex[] => [
            [l.x, l0, l.y - depth], [r.x, r0, r.y - depth], [r.x, r1, r.y - depth], [l.x, l1, l.y - depth]];
          const polygon = quad([left, right], back);
          const flip = side === 'north' || side === 'east';
          // A wrapped end reaches round the corner by the projection.
          const ahead = [left, right].map((p, index) => {
            const round = wrap === (index ? 1 : -1) ? wrap * projection : 0;
            return { x: p.x + dx * projection + Math.abs(dy) * round, y: p.y + dy * projection + Math.abs(dx) * round };
          });
          // Trim standing proud stays under a roof that falls towards it, such as a side eave's overhang.
          const front = quad(ahead, ahead.map(heights));
          const placed = [...polygon, ...front].map(place);
          const extent: Extent = {
            s: [Math.min(...placed.map(([s]) => s)), Math.max(...placed.map(([s]) => s))],
            t: [Math.min(...placed.map(([, t]) => t)), Math.max(...placed.map(([, t]) => t))],
          };
          const face = (vertices: Vertex[], endCap = false) => {
            if (surface.texels) appendSliced(surface, vertices, place, extent, edges, surface === base ? baseRing! : frameRing!);
            else append(surface, flip ? vertices.reverse() : vertices, ([x, h, z]) => [Boolean(dx) !== endCap ? z : x, h]);
          };
          face(front.slice());
          if (projection) {
            face([polygon[0], polygon[1], front[1], front[0]]);
            face([front[3], front[2], polygon[2], polygon[3]]);
            // End faces only where the member ends; at a seam inside a run, a roof clipping it would show a sliver.
            if (edges.left) face([polygon[0], front[0], front[3], polygon[3]], true);
            if (edges.right) face([front[1], polygon[1], polygon[2], front[2]], true);
          }
        };
        const plinth = pieces.foundation ? facade.plinthHeight : 0;
        const plinthFront = plinthProjection(kit, dy);
        const beamBottom = Math.max(plinth, upper.eave - facade.beamHeight);
        const middle = (cuts[i - 1] + cuts[i]) / 2;
        const cornerIndex = middle < postWidth ? 0 : middle > 1 - postWidth ? 1 : undefined;
        const corner = cornerIndex === undefined ? undefined : endCorners?.[cornerIndex];
        const plaster = (from: number, to: number) => {
          if (!corner) {
            panel(wall, from, to);
            return;
          }
          const postTop = Math.min(to, beamBottom);
          const sides = { left: true, right: true };
          panel(posts, from, Math.min(postTop, corner.insideTop), facade.trimProjection, 0, sides);
          const wrap = cuts[i - 1] === 0 ? -1 : cuts[i] === 1 ? 1 : 0;
          panel(posts, Math.max(from, corner.outsideBase), postTop, facade.trimProjection, wrap, sides);
          panel(wall, Math.max(from, corner.insideTop), Math.min(to, corner.outsideBase, postTop));
          panel(wall, Math.max(from, postTop), to);
        };
        const band = (from: number, to: number) => {
          if (from < plinth) panel(base, from, Math.min(to, plinth), plinthFront, 0, {
            // The ground's contact line already outlines the plinth's foot.
            top: to >= plinth, left: cuts[i - 1] === 0 && !runsOn(-1), right: cuts[i] === 1 && !runsOn(1),
          });
          // Above the eave, a gable end is filled with the kit's gable material.
          panel(gable, Math.max(from, upper.eave), to);
          // Timber beams cover each upper floor's slab edge and run under the eave.
          const beams = pieces.frame && facade.beamHeight
            ? [...upper.girts.map((top) => [top - facade.beamHeight, top + slab]), [beamBottom, upper.eave]]
              .filter(([low, high]) => high > low && low >= plinth)
            : [];
          let cursor = Math.max(from, plinth);
          for (const [low, high] of beams) {
            plaster(cursor, Math.min(to, low));
            panel(beam, Math.max(from, low), Math.min(to, high), facade.trimProjection, 0, {
              bottom: from <= low, top: to >= high,
              left: cuts[i - 1] === 0 && !runsOn(-1), right: cuts[i] === 1 && !runsOn(1),
            });
            cursor = Math.max(cursor, high);
            if (from >= low || to <= low || !shadows.contactOpacity) continue;
            const shadowDepth = Math.min(shadows.beamPixels * pixel,
              low - Math.max(from, plinth, value(lower, left), value(lower, right)));
            if (shadowDepth <= epsilon) continue;
            details.push({
              id: 'contact_shadow', turn, exteriorOnly: true,
              contactShadow: [Math.hypot(right.x - left.x, right.y - left.y), shadowDepth],
              position: [center.x + dx * 0.002, low - shadowDepth / 2, center.y - depth + dy * 0.002],
            });
          }
          plaster(cursor, Math.min(to, upper.eave));
        };
        let bottom = 0;
        for (const gap of gaps) {
          if (Math.abs(middle - 0.5) >= gap.width / 2) continue;
          band(bottom, gap.bottom);
          bottom = gap.head;
        }
        band(bottom, Infinity);
      }
    }
  }
  for (const opening of openings) details.push(...dressOpening(kit, faceFrame(opening, depth), opening));
  details.push(...adornWalls(building, kit, tiles, openings, depth));
  details.push(...eaveTrim(kit, tiles, depth), ...sideEaveBoards(kit, tiles, depth), ...flatRoofEdges(massing, kit, tiles, depth), ...roofProps(building, kit, depth), ...gableDetails(building, kit, tiles, depth));
  const wallMaterial = pieces.wall || kit.geometry.find(({ id }) => id === 'exterior_wall')!.material;
  const surface = (id: string, geometry: Surface, material?: string, extra?: Partial<ShellPiece>): ShellPiece[] =>
    geometry.vertices.length ? [{ id, material, position: [0, 0, 0], surface: geometry, exteriorOnly: true, ...extra }] : [];
  return [...surface('exterior-roof', roof, roofMaterial, { roof: true, tint: roofTint }),
    ...surface('exterior-deck', deck, wallMaterial, { roof: true }),
    ...surface('exterior-gable', gable, kit.materials.some(({ id }) => id === pieces.gableFill) ? pieces.gableFill : wallMaterial),
    ...surface('exterior-wall', wall, wallMaterial),
    // Trim tops catch the light even under the house's own shadow, so a ledge doesn't read as a second outline.
    ...surface('exterior-wall-beam', beam, pieces.frame, { sunlit: true }),
    ...surface('exterior-wall-posts', posts, pieces.frame, { sunlit: true }),
    ...surface('exterior-base', base, pieces.foundation, { sunlit: true }),
    ...surface('exterior-flashing', flashing, pieces.trim, { roof: true, sunlit: true }), ...details];
}

/**
 * How far the plinth stands proud of a wall. Only south faces project, so the plinth's top shows; elsewhere the game
 * camera would show the projection as a strip down the whole side.
 */
function plinthProjection(kit: ArchitectureKit, dy: number) {
  const { facade } = kit.appearance;
  return dy > 0 ? facade.trimProjection + facade.plinthDepthPixels / kit.pixelsPerTile : 0;
}

/** A tile edge seen from outside: its centre, the along direction (left to right) and the outward direction. */
interface Face { center: Cell; along: Cell; out: Cell; turn: number; depth: number }

function faceFrame({ x, y, side }: Cell & { side: CompassSide }, depth: number): Face {
  const { dx, dy, turn } = wallDirections.find((direction) => direction.side === side)!;
  return { center: { x: x + 0.5 + dx / 2, y: y + 0.5 + dy / 2 }, along: { x: dy, y: -dx }, out: { x: dx, y: dy }, turn, depth };
}

/** A point `along` from the face centre, `up` from the ground and `out` in front of the wall. */
const onFace = ({ center, along: a, out: o, depth }: Face, along: number, up: number, out: number): ShellPiece['position'] =>
  [center.x + a.x * along + o.x * out, up, center.y + a.y * along + o.y * out - depth];

type DressedOpening = Cell & { side: CompassSide; bottom: number; head: number; width: number; door: boolean;
  art: ArchitectureKit['sprites'][number] };

/**
 * The art one pixel behind the wall face, shaded by the head and reveals, with a stone step and surround at a door
 * and a projecting sill under a window.
 */
function dressOpening(kit: ArchitectureKit, face: Face, { art, bottom, head, width, door }: DressedOpening): ShellPiece[] {
  const { pieces, facade, shadows } = kit.appearance;
  const pixel = 1 / kit.pixelsPerTile;
  const [wallWidth, wallHeight, wallThickness] = kit.geometry.find(({ id }) => id === 'exterior_wall')!.sizeTiles;
  const stone = kit.materials.some(({ id }) => id === pieces.foundation);
  const trim = pieces.trim || pieces.foundation;
  const { turn } = face;
  // The game camera draws depth upwards, so the art behind the face shows one pixel higher on a south face.
  const rise = face.out.y > 0 ? pixel : 0;
  const result: ShellPiece[] = [];
  // Stone with a drawn border is built as trim boxes, one surface per material; other stone is a scaled wall block.
  const surfaces = new Map<string, Surface>();
  const block = (material: string, along: number, up: number, out: number, size: [number, number, number],
    edges: Edges, sill?: true) => {
    const ring = ringOf(kit, material);
    if (!ring) {
      result.push({ id: 'exterior_wall', material, turn, sill, exteriorOnly: true, position: onFace(face, along, up, out),
        scale: [size[0] / wallWidth, size[1] / wallHeight, size[2] / wallThickness] });
      return;
    }
    if (!surfaces.has(material)) surfaces.set(material, { vertices: [], tiles: [], texels: true });
    appendTrimBox(surfaces.get(material)!, ring, kit.pixelsPerTile, onFace(face, along, up, out),
      [face.along.x, 0, face.along.y], [0, 1, 0], [face.out.x, 0, face.out.y], size, along - size[0] / 2, edges);
  };
  const all = { left: true, right: true, bottom: true, top: true };
  const shadeBelow = (along: number, top: number, span: number, height: number, out = 0.004) => {
    if (height && shadows.contactOpacity)
      result.push({ id: 'contact_shadow', turn, exteriorOnly: true, contactShadow: [span, height],
        position: onFace(face, along, top - height / 2, out) });
  };
  // A quarter roll turns the downward fade sideways, away from the casting edge.
  const shadeBeside = (edge: number, toward: -1 | 1, from: number, to: number, span: number, out = 0.004) => {
    if (span && to > from && shadows.contactOpacity)
      result.push({ id: 'contact_shadow', turn, roll: toward * Math.PI / 2, exteriorOnly: true,
        contactShadow: [to - from, span], position: onFace(face, edge + toward * span / 2, (from + to) / 2, out) });
  };
  const side = shadows.sidePixels * pixel;
  const back = -pixel + 0.004;
  shadeBelow(0, head, width, side, back);
  shadeBeside(-width / 2, 1, bottom, head, side, back);
  shadeBeside(width / 2, -1, bottom, head, side, back);
  const framed = door && stone && facade.jambWidthPixels > 0;
  if (door && stone && bottom > 0) {
    const stepWidth = width + facade.stepExtraWidthPixels * pixel;
    const stepFront = facade.stepDepthPixels * pixel;
    block(pieces.foundation, 0, 0, (stepFront - pixel) / 2, [stepWidth, bottom + 0.002, stepFront + pixel], all);
    // The nosing shades the riser, and the doorway shades the tread just in front of it.
    shadeBelow(0, bottom, stepWidth, bottom, stepFront + 0.004);
    if (shadows.contactOpacity)
      result.push({ id: 'contact_shadow', turn, flat: true, exteriorOnly: true, contactShadow: [stepWidth, 2 * pixel],
        position: onFace(face, 0, bottom + 0.004, 0) });
  }
  if (framed) {
    // The surround stands proud of the wall. Its head is lifted by the projection so that, in the
    // game camera, it meets the opening without covering the door.
    const jamb = facade.jambWidthPixels * pixel;
    const proud = facade.jambDepthPixels * pixel;
    const top = head + rise + (face.out.y > 0 ? proud : 0);
    const surround = (left: number, right: number, up: number, height: number, edges: Edges) =>
      block(trim, (left + right) / 2, up, (proud - pixel) / 2, [right - left, height, proud + pixel], edges);
    // The head's border closes the jambs' tops.
    const jambEdges = { left: true, right: true, bottom: true };
    surround(-width / 2 - jamb, -width / 2, 0, top, jambEdges);
    surround(width / 2, width / 2 + jamb, 0, top, jambEdges);
    surround(-width / 2 - jamb, width / 2 + jamb, top, jamb, all);
    shadeBeside(-width / 2 - jamb, -1, 0, top, side);
    shadeBeside(width / 2 + jamb, 1, 0, top, side);
  }
  if (!door && stone && facade.sillHeightPixels) {
    const sill = width + facade.sillOverhangPixels * pixel;
    const height = facade.sillHeightPixels * pixel;
    const front = facade.trimProjection + facade.sillDepthPixels * pixel;
    block(trim, 0, bottom - height, (front - pixel) / 2, [sill, height + 0.002, front + pixel], all, true);
    shadeBelow(0, bottom - height, sill + pixel, shadows.sillPixels * pixel);
  }
  // A window's head carries a timber lintel as wide as its sill.
  if (!door && pieces.frame && facade.sillHeightPixels) {
    const lintel = width + facade.sillOverhangPixels * pixel;
    const height = facade.sillHeightPixels * pixel;
    const front = facade.trimProjection;
    block(pieces.frame, 0, head + rise, (front - pixel) / 2, [lintel, height + 0.002, front + pixel], all);
    shadeBelow(0, head + rise, lintel + pixel, shadows.sillPixels * pixel);
  }
  // The art's transparent bottom row drops below the threshold or sill.
  result.push({ id: art.id, sprite: true, turn, exteriorOnly: true, position: onFace(face, 0, bottom - pixel, -pixel) });
  // At the wall face, the arch's open top corners show the wall or the surround.
  result.push({ id: art.id, sprite: true, turn, exteriorOnly: true, position: onFace(face, 0, bottom - pixel + rise, 0.003),
    shoulders: framed ? trim : pieces.wall || kit.geometry.find(({ id }) => id === 'exterior_wall')!.material });
  for (const [material, surface] of surfaces)
    result.push({ id: 'exterior-opening-stone', material, position: [0, 0, 0], surface, exteriorOnly: true, sunlit: true });
  return result;
}

/**
 * Runs of wall standing on the ground with nothing in front of them, along one line. Courtyard runs face a hole.
 */
function wallRuns(massing: BuildingMassing, tiles: Map<string, Tile>) {
  type Run = { side: CompassSide; courtyard: boolean; line: number; from: number; to: number; eave: number; girts: number[] };
  const runs = new Map<string, Run>();
  const edges = [...tiles.values()].flatMap(({ x, y, planes }) => wallDirections
    .filter(({ dx, dy }) => !tiles.has(key(x + dx, y + dy)))
    .map(({ side, dx, dy }) => {
      const point = { x: x + 0.5 + dx / 2, y: y + 0.5 + dy / 2 };
      const { eave, girts } = exposed(planes, point);
      return { side, courtyard: inHole(massing, x + dx, y + dy), line: dx ? point.x : point.y, at: dx ? y : x, eave, girts };
    }))
    .sort((a, b) => a.side.localeCompare(b.side) || a.line - b.line || a.at - b.at);
  const result: Run[] = [];
  for (const edge of edges) {
    const id = `${edge.side},${edge.courtyard},${edge.line}`;
    const run = runs.get(id);
    if (run && run.to === edge.at) {
      run.to++;
      run.eave = Math.min(run.eave, edge.eave);
      run.girts = [...new Set([...run.girts, ...edge.girts])];
      continue;
    }
    const next = { side: edge.side, courtyard: edge.courtyard, line: edge.line, from: edge.at, to: edge.at + 1, eave: edge.eave,
      girts: edge.girts };
    runs.set(id, next);
    result.push(next);
  }
  return result;
}

/** Kit adornment rules laid out along every wall run, clear of the openings and their dressing. */
function adornWalls(building: Building, kit: ArchitectureKit, tiles: Map<string, Tile>, openings: DressedOpening[],
  depth: number): ShellPiece[] {
  const { adornments, facade, pieces, shadows } = kit.appearance;
  if (!adornments.rules.length && !adornments.weathering.strength) return [];
  const massing = building.massing!;
  const pixel = 1 / kit.pixelsPerTile;
  const stone = kit.materials.some(({ id }) => id === pieces.foundation);
  const frame = kit.materials.some(({ id }) => id === pieces.frame);
  const corner = frame ? facade.postPixels : 1;
  const result: ShellPiece[] = [];
  for (const run of wallRuns(massing, tiles)) {
    const { dx, dy, turn } = wallDirections.find(({ side }) => side === run.side)!;
    // Positions along the run increase from the plan origin, so north and east walls read right to left.
    const reverse = run.side === 'north' || run.side === 'east';
    const alongSign = reverse ? -1 : 1;
    const position = (along: number, up: number, out: number): ShellPiece['position'] => dx
      ? [run.line + dx * out, up * pixel, along * pixel - depth]
      : [along * pixel, up * pixel, run.line + dy * out - depth];
    const onRun = openings.filter((opening) => opening.side === run.side &&
      (dx ? opening.x + 0.5 + dx / 2 === run.line && opening.y >= run.from && opening.y < run.to
        : opening.y + 0.5 + dy / 2 === run.line && opening.x >= run.from && opening.x < run.to));
    const holes = onRun.map(({ x, y, width, bottom, head, door }) => {
      const center = (dx ? y : x) + 0.5;
      const margin = stone ? (door ? facade.jambWidthPixels : facade.sillOverhangPixels / 2) * pixel : 0;
      return {
        left: (center - width / 2 - margin) / pixel, right: (center + width / 2 + margin) / pixel,
        bottom: bottom / pixel - (stone && !door ? facade.sillHeightPixels : 0),
        // A south door's surround head is lifted one pixel, as in dressOpening.
        top: head / pixel + (stone && door ? facade.jambDepthPixels + facade.jambWidthPixels + (dy > 0 ? 1 : 0) : 0) +
          (!door && kit.appearance.pieces.frame ? facade.sillHeightPixels + (dy > 0 ? 1 : 0) : 0),
      };
    });
    if (frame) {
      const [, slab] = storeyHeights(kit);
      for (const girt of run.girts)
        holes.push({ left: run.from / pixel, right: run.to / pixel,
          bottom: (girt - facade.beamHeight) / pixel, top: (girt + slab) / pixel });
    }
    const entrance = onRun.find((opening) => 'entrance' in opening);
    const top = run.eave - (frame ? facade.beamHeight : 0);
    const { decorations, tint } = layoutWallAdornments({
      key: `${building.id}/${run.side}/${run.line}/${run.from}`,
      side: run.courtyard ? 'courtyard' : run.side, adornments, sprites: kit.sprites, openings: holes, reverse,
      entrance: entrance && ((dx ? entrance.y : entrance.x) + 0.5) / pixel,
      bounds: {
        left: run.from / pixel + corner, right: run.to / pixel - corner,
        bottom: stone ? facade.plinthHeight / pixel : 0, top: top / pixel - 1,
      },
    });
    if (tint) result.push({ id: 'wall_weathering', wallTint: tint, turn, exteriorOnly: true,
      position: position(tint.left + tint.width / 2, tint.bottom + tint.height / 2, 0.001) });
    const ledge = stone ? plinthProjection(kit, dy) : 0;
    for (const { art, box } of decorations) {
      const [ax, ay] = art.anchorPixels;
      const along = (alongSign > 0 ? box.left : box.right) + alongSign * ax;
      // Details at the foot of the wall stand on the front edge of a projecting plinth, not behind its top.
      const out = (box.bottom === Math.ceil(facade.plinthHeight / pixel) ? ledge : 0) + 0.002;
      result.push({ id: art.id, sprite: true, turn, exteriorOnly: true, position: position(along, box.top - ay - 1, out) });
      // Ornaments project from the wall and shade it just below. The art's bottom row is transparent.
      if (art.category === 'ornament' && shadows.contactOpacity)
        result.push({ id: 'contact_shadow', turn, exteriorOnly: true,
          contactShadow: [(box.right - box.left) * pixel, shadows.sillPixels * pixel],
          position: position((box.left + box.right) / 2, box.bottom + 1 - shadows.sillPixels / 2, 0.003) });
    }
  }
  return result;
}

/** An axis-aligned box of a kit material, in plan coordinates: x and y span the footprint, from `up` for `height`. */
function box(kit: ArchitectureKit, material: string, [x0, x1]: [number, number], [y0, y1]: [number, number],
  up: number, height: number, depth: number, extra: Partial<ShellPiece> = {}): ShellPiece {
  const [wallWidth, wallHeight, wallThickness] = kit.geometry.find(({ id }) => id === 'exterior_wall')!.sizeTiles;
  return { id: 'exterior_wall', material, exteriorOnly: true, ...extra, position: [(x0 + x1) / 2, up, (y0 + y1) / 2 - depth],
    scale: [(x1 - x0) / wallWidth, height / wallHeight, (y1 - y0) / wallThickness] };
}

/** The parapet rim's thickness: half the stock wall, in whole art pixels. */
function parapetRim(kit: ArchitectureKit) {
  const thickness = kit.geometry.find(({ id }) => id === 'exterior_wall')!.sizeTiles[2];
  return Math.round(thickness / 2 * kit.pixelsPerTile) / kit.pixelsPerTile;
}

/**
 * Parapets along every edge of a flat roof that drops away, with a coping, merlons and a frieze on the front.
 * Runs gather edges on one line at one height. At an inside corner a run reaches across the rim of the run it meets.
 */
function flatRoofEdges(massing: BuildingMassing, kit: ArchitectureKit, tiles: Map<string, Tile>, depth: number): ShellPiece[] {
  const { roof: look, pieces, facade, shadows } = kit.appearance;
  if (!look.parapetHeight) return [];
  const pixel = 1 / kit.pixelsPerTile;
  const rim = parapetRim(kit);
  const wallMaterial = pieces.wall || kit.geometry.find(({ id }) => id === 'exterior_wall')!.material;
  const trim = pieces.trim || pieces.foundation;
  const coping = kit.materials.some(({ id }) => id === trim) ? look.copingPixels * pixel : 0;
  const frieze = kit.materials.some(({ id }) => id === pieces.frieze) ? Math.min(facade.friezePixels * pixel, look.parapetHeight) : 0;
  const heightAt = (x: number, y: number, point: Cell) => {
    const tile = tiles.get(key(x, y));
    return tile ? value(exposed(tile.planes, point), point) : 0;
  };
  const edges = [...tiles.values()].flatMap(({ x, y, planes }) => {
    const center = { x: x + 0.5, y: y + 0.5 };
    const plane = exposed(planes, center);
    if (plane.x || plane.y) return [];
    return wallDirections.flatMap(({ side, dx, dy }) => {
      const point = { x: center.x + dx / 2, y: center.y + dy / 2 };
      if (heightAt(x + dx, y + dy, point) >= plane.offset - epsilon) return [];
      return [{ side, dx, dy, x, y, height: plane.offset, line: dx ? point.x : point.y, at: dx ? y : x,
        courtyard: inHole(massing, x + dx, y + dy) }];
    });
  }).sort((a, b) => a.side.localeCompare(b.side) || a.line - b.line || a.height - b.height || a.at - b.at);
  type Edge = typeof edges[number];
  const runs: (Edge & { to: number })[] = [];
  for (const edge of edges) {
    const last = runs[runs.length - 1];
    if (last && last.side === edge.side && last.line === edge.line && last.height === edge.height &&
      last.courtyard === edge.courtyard && last.to === edge.at) last.to++;
    else runs.push({ ...edge, to: edge.at + 1 });
  }
  const result: ShellPiece[] = [];
  for (const run of runs) {
    const { dx, dy, height } = run;
    // A tile diagonally outward beyond an end makes that end an inside corner.
    const inside = (end: -1 | 1) => {
      const along = end < 0 ? run.at - 1 : run.to;
      const [x, y] = dx ? [run.x + dx, along] : [along, run.y + dy];
      return tiles.has(key(x, y));
    };
    const ends = ([-1, 1] as const).map((end) => inside(end) ? rim : 0);
    // A box from `inward` inside the edge to `outward` beyond it, along the run widened by `[before, after]`.
    const strip = (material: string, inward: number, outward: number, up: number, tall: number, [before, after]: number[],
      span: [number, number] = [run.at, run.to], extra?: Partial<ShellPiece>) => {
      const across: [number, number] = (dx || dy) > 0 ? [run.line - inward, run.line + outward] : [run.line - outward, run.line + inward];
      const along: [number, number] = [span[0] - before, span[1] + after];
      return box(kit, material, dx ? across : along, dx ? along : across, up, tall, depth, { roof: true, ...extra });
    };
    result.push(strip(wallMaterial, rim, 0, height, look.parapetHeight, ends));
    const top = height + look.parapetHeight;
    // Only the outer front wall gets the coping overhang, the frieze and the coping's shadow.
    const front = run.side === 'south' && !run.courtyard;
    const overhang = front ? facade.trimProjection : 0;
    if (coping) result.push(strip(trim, rim, overhang, top, coping, ends));
    if (front && frieze) result.push(strip(pieces.frieze, rim, overhang, top - frieze, frieze, [0, 0]));
    if (front && coping && shadows.beamPixels && shadows.contactOpacity)
      result.push({ id: 'contact_shadow', roof: true, exteriorOnly: true,
        contactShadow: [run.to - run.at, shadows.beamPixels * pixel],
        position: [(run.at + run.to) / 2, top - shadows.beamPixels * pixel / 2, run.line + overhang + 0.004 - depth] });
    if (look.merlonPixels && look.merlonHeightPixels && !inside(-1) && !inside(1)) {
      // Merlons stand on the coping, evenly spaced and centred on the run, each with its own cap.
      const size = look.merlonPixels * pixel;
      const gap = look.merlonGapPixels * pixel;
      const length = run.to - run.at;
      const count = Math.max(1, Math.floor((length + gap) / (size + gap)));
      const start = run.at + (length - count * size - (count - 1) * gap) / 2;
      const up = top + coping;
      const tall = look.merlonHeightPixels * pixel;
      for (let i = 0; i < count; i++) {
        const span: [number, number] = [start + i * (size + gap), start + i * (size + gap) + size];
        result.push(strip(wallMaterial, rim, 0, up, tall, [0, 0], span));
        if (coping) result.push(strip(trim, rim, 0, up + tall, coping, [0, 0], span));
      }
    }
  }
  return result;
}

/** Roof adornment rules stand props on each flat block's deck, clear of the parapets, holes and taller blocks. */
function roofProps(building: Building, kit: ArchitectureKit, depth: number): ShellPiece[] {
  const { adornments, shadows } = kit.appearance;
  if (!adornments.rules.some(({ walls }) => walls.includes('roof'))) return [];
  const massing = building.massing!;
  const pixel = 1 / kit.pixelsPerTile;
  const rim = parapetRim(kit);
  const clear = ROOF_PROP_CLEARANCE;
  const result: ShellPiece[] = [];
  for (const block of massing.blocks.filter(({ roof }) => roof.kind === 'flat')) {
    const deck = blockHeight(block, kit);
    const south = block.y + block.depth;
    // Layout boxes run east from the block's west edge and north from its south edge, in art pixels.
    const area = ({ x, y, width, depth: rows }: BuildingArea, grow: number) => ({
      left: (x - block.x - grow) / pixel - clear, right: (x + width - block.x + grow) / pixel + clear,
      bottom: (south - y - rows - grow) / pixel - clear, top: (south - y + grow) / pixel + clear,
    });
    const covers = massing.blocks.filter((other) => other !== block && blockHeight(other, kit) > deck);
    const { decorations } = layoutWallAdornments({
      key: `${building.id}/roof/${block.id}`, side: 'roof', sprites: kit.sprites, reverse: false,
      openings: [...(massing.holes ?? []).map((hole) => area(hole, rim)), ...covers.map((other) => area(other, 0))],
      adornments: { ...adornments, weathering: { ...adornments.weathering, strength: 0 } },
      bounds: { left: rim / pixel + clear, right: (block.width - rim) / pixel - clear,
        bottom: rim / pixel + clear, top: (block.depth - rim) / pixel - clear },
    });
    for (const { art, box: place } of decorations) {
      const x = block.x + (place.left + art.anchorPixels[0]) * pixel;
      const z = south - (place.bottom + place.top) / 2 * pixel - depth;
      // Prop art keeps a transparent bottom row under its anchor, so the art sinks one pixel to stand on the deck.
      result.push({ id: art.id, sprite: true, castShadow: true, roof: true, exteriorOnly: true, position: [x, deck - pixel, z] });
      // The sun stands behind the house, so each prop's shadow falls forward from its base.
      if (shadows.contactOpacity) {
        const reach = art.pixels[0] / 4 * pixel;
        result.push({ id: 'contact_shadow', flat: true, roof: true, exteriorOnly: true,
          contactShadow: [(place.right - place.left) * pixel, reach],
          position: [block.x + (place.left + place.right) / 2 * pixel, deck + 0.003, z + reach / 2] });
      }
    }
  }
  return result;
}

/**
 * The ridge cap along each gable, rake boards up the gable ends facing the game camera, and the kit's vent in a
 * front gable that stands clear of the blocks before it.
 */
function gableDetails(building: Building, kit: ArchitectureKit, tiles: Map<string, Tile>, depth: number): ShellPiece[] {
  const { roof: look, pieces, facade } = kit.appearance;
  const pixel = 1 / kit.pixelsPerTile;
  const result: ShellPiece[] = [];
  const cap = kit.geometry.find(({ id }) => id === pieces.ridge);
  const rake = kit.geometry.find(({ id }) => id === pieces.rake);
  const vent = kit.sprites.find(({ id, placement }) => id === pieces.vent && placement === 'wall');
  const roofMaterial = building.roof.material || pieces.roofMaterial;
  const rakeRing = rake && ringOf(kit, rake.material);
  const boards: Surface = { vertices: [], tiles: [], texels: true };
  // The kit's ridge material wins; otherwise the roof material names its own cap, or the cap is the roof itself.
  const capMaterial = pieces.ridgeMaterial || kit.materials.find(({ id }) => id === roofMaterial)?.ridgeCap || roofMaterial;
  const capRing = ringOf(kit, capMaterial);
  const caps: Surface = { vertices: [], tiles: [], texels: true };
  for (const block of building.massing!.blocks) {
    const { roof } = block;
    if (roof.kind !== 'gable') continue;
    const eave = blockHeight(block, kit);
    const alongY = roof.ridge === 'y';
    const span = alongY ? block.width : block.depth;
    const length = alongY ? block.depth : block.width;
    const size = alongY ? look.frontRidgeSize : look.sideRidgeSize;
    if (cap && size) {
      // Seat a narrow row of ridge tiles into the roof so it separates the slopes.
      const [capWidth, capHeight, capLength] = cap.sizeTiles;
      const position: Vector = [block.x + (alongY ? span : length) / 2, eave + roof.rise - capHeight * size / 2,
        block.y + (alongY ? length : span) / 2 - depth];
      if (capRing) {
        // A bordered cap is a round beam as wide as the kit's cap, lying on the ridge. It runs out over the
        // roof's overhang, and at a raked gable past the front of the rake boards; either way it sticks out a few
        // pixels, as a beam end does.
        const radius = capWidth * size / 2;
        const beyond = 3 * pixel;
        const reach = look.overhang + look.rakeProjection + look.rakeDepth / 2 + beyond;
        const front = alongY ? reach : look.overhang + beyond;
        const back = alongY && look.rearRake ? reach : look.overhang + beyond;
        // Seated on the ridge, so both outlined edges stay above the slopes.
        position[1] = eave + roof.rise;
        if (alongY) position[2] += (front - back) / 2;
        appendHalfLog(caps, capRing, kit.pixelsPerTile, position, alongY ? [0, 0, 1] : [1, 0, 0], [0, 1, 0],
          alongY ? [1, 0, 0] : [0, 0, 1], length + front + back, radius, 4);
      } else {
        result.push({ id: cap.id, material: capMaterial, roof: true, ridge: true, exteriorOnly: true, position,
          scale: [size, size, length / capLength], turn: alongY ? undefined : 1 });
      }
    }
    if (!alongY) continue;
    const ends = [{ line: block.y + block.depth, out: 1 }, ...(look.rearRake ? [{ line: block.y, out: -1 }] : [])];
    for (const { line, out } of ends) {
      if (rake && look.rakePixels && look.rakeDepth) {
        const [beamLength, beamHeight, beamDepth] = rake.sizeTiles;
        // Each board runs from the eave overhang to the ridge along the verge, lapping onto the roof edge.
        const pitch = Math.atan2(roof.rise, span / 2);
        const run = span / 2 + look.overhang;
        const low = eave - Math.tan(pitch) * look.overhang;
        const board = look.rakePixels * pixel;
        for (const side of [-1, 1]) {
          const position: Vector = [block.x + span / 2 + side * run / 2, (low + eave + roof.rise) / 2 - board * 0.6,
            line + out * (look.overhang + look.rakeProjection) - depth];
          const boardLength = Math.hypot(run, eave + roof.rise - low);
          if (rakeRing) {
            // The board's lower end is its own end; at the ridge it meets the other board.
            const roll = -side * pitch;
            appendTrimBox(boards, rakeRing, kit.pixelsPerTile, position, [Math.cos(roll), Math.sin(roll), 0],
              [-Math.sin(roll), Math.cos(roll), 0], [0, 0, out], [boardLength, board, look.rakeDepth], 0,
              { bottom: true, top: true, left: side < 0, right: side > 0 }, true);
            continue;
          }
          result.push({ id: rake.id, roof: true, exteriorOnly: true, roll: -side * pitch, position,
            scale: [boardLength / beamLength, board / beamHeight, look.rakeDepth / beamDepth] });
        }
      }
      const apex = Math.floor(block.x + span / 2);
      if (out > 0 && vent && vent.pixels[1] * pixel < roof.rise && !tiles.has(key(apex, line)))
        result.push({ id: vent.id, sprite: true, tint: facade.ventTint, exteriorOnly: true,
          position: [block.x + span / 2, eave + (roof.rise - vent.pixels[1] * pixel) / 3, line + 0.002 - depth] });
    }
  }
  if (boards.vertices.length)
    result.push({ id: 'exterior-rake-boards', material: rake!.material, position: [0, 0, 0], surface: boards, roof: true,
      exteriorOnly: true, sunlit: true });
  if (caps.vertices.length)
    result.push({ id: 'exterior-ridge-caps', material: capMaterial, position: [0, 0, 0], surface: caps, roof: true,
      ridge: true, exteriorOnly: true, sunlit: true });
  return result;
}

/** Whether the roof drops away beyond a tile towards (dx, dy): to the ground, into a hole or onto a lower roof. */
function dropsAway(tiles: Map<string, Tile>, { x, y, planes }: Tile, dx: number, dy: number) {
  const neighbour = tiles.get(key(x + dx, y + dy));
  if (!neighbour) return true;
  const point = { x: x + 0.5 + dx / 2, y: y + 0.5 + dy / 2 };
  return value(exposed(neighbour.planes, point), point) < value(exposed(planes, point), point) - epsilon;
}

/**
 * Where a tile's roof edge drops away, the roof runs on past the wall by `overhang`, with a square at each outside
 * corner. Flat roofs drop these patches, since their parapets stand at the edge instead.
 */
function roofOverhangs(tiles: Map<string, Tile>, tile: Tile, overhang: number): Cell[][] {
  if (!overhang) return [];
  const { x, y } = tile;
  const open = (dx: number, dy: number) => dropsAway(tiles, tile, dx, dy);
  const strips = wallDirections.filter(({ dx, dy }) => open(dx, dy)).map(({ dx, dy }) => {
    const a = { x: x + (dx > 0 ? 1 : 0), y: y + (dy > 0 ? 1 : 0) };
    const b = { x: a.x + Math.abs(dy), y: a.y + Math.abs(dx) };
    return [a, b, { x: b.x + dx * overhang, y: b.y + dy * overhang }, { x: a.x + dx * overhang, y: a.y + dy * overhang }];
  });
  const squares = [-1, 1].flatMap((dx) => [-1, 1].flatMap((dy) => {
    if (!open(dx, 0) || !open(0, dy) || !open(dx, dy)) return [];
    const corner = { x: x + (dx > 0 ? 1 : 0), y: y + (dy > 0 ? 1 : 0) };
    const far = { x: corner.x + dx * overhang, y: corner.y + dy * overhang };
    return [[corner, { x: far.x, y: corner.y }, far, { x: corner.x, y: far.y }]];
  }));
  // Wind every patch like the tile square, so the roof faces keep one orientation.
  const area = (points: Cell[]) => points.reduce((sum, p, i) => {
    const next = points[(i + 1) % points.length];
    return sum + p.x * next.y - next.x * p.y;
  }, 0);
  return [...strips, ...squares].map((points) => area(points) > 0 ? points.reverse() : points);
}

/**
 * A timber board along each east and west eave, lying on the roof's edge. The game camera sees these eaves edge on,
 * so the board's top marks the roof's side as the rake boards mark its front.
 */
function sideEaveBoards(kit: ArchitectureKit, tiles: Map<string, Tile>, depth: number): ShellPiece[] {
  const { roof: look, pieces } = kit.appearance;
  const rake = kit.geometry.find(({ id }) => id === pieces.rake);
  if (!rake || !look.rakePixels || !look.overhang) return [];
  const pixel = 1 / kit.pixelsPerTile;
  const width = look.rakePixels * pixel;
  // One art pixel proud of the tiles, so the board's ends barely stand above the roof's back edge.
  const thickness = pixel;
  const [repeatX] = kit.materials.find(({ id }) => id === rake.material)!.repeatTiles;
  const ring = ringOf(kit, rake.material);
  const surface: Surface = { vertices: [], tiles: [], ...(ring && { texels: true as const }) };
  // One texel column runs along the board, so its grain follows its length.
  const along = ([, , z]: Vertex): [number, number] => [0.4 * repeatX, z];
  // With a border, the board is mapped in plan, across and northwards, so the ring runs down its long edges.
  const place = ([vx, , vz]: Vertex): [number, number] => [vx * kit.pixelsPerTile, -vz * kit.pixelsPerTile];
  const eaveOf = (tile: Tile | undefined, dx: number) => {
    if (!tile || !dropsAway(tiles, tile, dx, 0)) return;
    const edge = { x: tile.x + 0.5 + dx / 2, y: tile.y + 0.5 };
    const plane = exposed(tile.planes, edge);
    return !plane.y && plane.x * dx < 0 ? plane : undefined;
  };
  for (const tile of tiles.values()) {
    for (const dx of [-1, 1]) {
      const plane = eaveOf(tile, dx);
      if (!plane) continue;
      const { x, y } = tile;
      const corner = (dy: number) => dropsAway(tiles, tile, 0, dy) && dropsAway(tiles, tile, dx, dy);
      const north = y - (corner(-1) ? look.overhang : 0);
      const south = y + 1 + (corner(1) ? look.overhang : 0);
      const outer = x + (dx > 0 ? 1 : 0) + dx * look.overhang;
      const inner = outer - dx * width;
      const at = (px: number, z: number, lift: number): Vertex => [px, value(plane, { x: px, y: z }) + lift, z - depth];
      const faces: Vertex[][] = [
        [at(outer, north, thickness), at(outer, south, thickness), at(inner, south, thickness), at(inner, north, thickness)],
        [at(outer, north, 0), at(outer, south, 0), at(outer, south, thickness), at(outer, north, thickness)],
        [at(inner, north, 0), at(inner, south, 0), at(inner, south, thickness), at(inner, north, thickness)],
      ];
      // Ends close the board where the next tile along carries none.
      const ends = ([[north, -1], [south, 1]] as const).filter(([, dy]) => !eaveOf(tiles.get(key(x, y + dy)), dx));
      for (const [line] of ends)
        faces.push([at(outer, line, 0), at(inner, line, 0), at(inner, line, thickness), at(outer, line, thickness)]);
      const extent: Extent = { s: [Math.min(inner, outer) * kit.pixelsPerTile, Math.max(inner, outer) * kit.pixelsPerTile],
        t: [-(south - depth) * kit.pixelsPerTile, -(north - depth) * kit.pixelsPerTile] };
      const edges = { left: true, right: true, bottom: ends.some(([, dy]) => dy > 0), top: ends.some(([, dy]) => dy < 0) };
      for (const face of faces)
        if (ring) appendSliced(surface, face, place, extent, edges, ring);
        else append(surface, face, along);
    }
  }
  return surface.vertices.length ? [{ id: 'exterior-eave-boards', material: rake.material, position: [0, 0, 0], surface,
    roof: true, exteriorOnly: true, sunlit: true }] : [];
}

/** A trim board under each south eave's overhang, from the wall to the roof's edge. */
function eaveTrim(kit: ArchitectureKit, tiles: Map<string, Tile>, depth: number): ShellPiece[] {
  const { roof: look, pieces } = kit.appearance;
  const trim = kit.geometry.find(({ id }) => id === pieces.eave);
  if (!trim || !look.eavePixels || !look.overhang) return [];
  const [trimWidth, trimHeight, trimLength] = trim.sizeTiles;
  const band = look.eavePixels / kit.pixelsPerTile;
  // Only an eave: the roof falls towards the south edge, which drops away.
  const eaveAt = (tile: Tile | undefined) => {
    if (!tile || !dropsAway(tiles, tile, 0, 1)) return;
    const plane = exposed(tile.planes, { x: tile.x + 0.5, y: tile.y + 1 });
    return plane.y < 0 ? plane : undefined;
  };
  const ring = ringOf(kit, trim.material);
  const boards: Surface = { vertices: [], tiles: [], texels: true };
  const result = [...tiles.values()].flatMap((tile): ShellPiece[] => {
    const { x, y } = tile;
    const plane = eaveAt(tile);
    if (!plane) return [];
    if (ring) {
      // The board runs on along the eave and ends where the eave does.
      const ends = { bottom: true, left: !eaveAt(tiles.get(key(x - 1, y))), right: !eaveAt(tiles.get(key(x + 1, y))) };
      appendTrimBox(boards, ring, kit.pixelsPerTile, [x + 0.5, plane.eave - band, y + 1 + look.overhang / 2 - depth],
        [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, band, look.overhang], x, ends);
      return [];
    }
    return [{ id: trim.id, roof: true, exteriorOnly: true, turn: 1,
      position: [x + 0.5, plane.eave - band, y + 1 + look.overhang / 2 - depth],
      scale: [look.overhang / trimWidth, band / trimHeight, 1 / trimLength] }];
  });
  if (boards.vertices.length)
    result.push({ id: 'exterior-eave-trim', material: trim.material, position: [0, 0, 0], surface: boards, roof: true,
      exteriorOnly: true, sunlit: true });
  return result;
}
