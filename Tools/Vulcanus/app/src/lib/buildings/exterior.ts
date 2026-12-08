import type { Building, BuildingArea, BuildingBlock, BuildingMassing, CompassSide, WindowSize } from '../../types/building';
import type { ArchitectureKit, ShellPiece } from './architectureKit';
import { ROOF_PROP_CLEARANCE, windowArt } from './architectureKit';
import { insideArea, wallDirections } from './grid';
import { layoutWallAdornments } from './wallAdornments';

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
  const inBounds = ({ x, y, width, depth }: BuildingArea) =>
    [x, y, width, depth].every(Number.isInteger) && x >= 0 && y >= 0 && width >= 1 && depth >= 1 &&
    x + width <= building.width && y + depth <= building.depth;
  if (blocks.some((block) => !inBounds(block) || !Number.isInteger(block.storeys) || block.storeys < 1 ||
    (block.height !== undefined && !(Number.isFinite(block.height) && block.height > 0)) ||
    (block.roof.kind !== 'flat' && !(Number.isFinite(block.roof.rise) && block.roof.rise > 0))))
    return ['Blocks need tile-aligned footprints inside the interior plan bounds, at least one storey, a positive wall height, and a rise on pitched roofs.'];
  if (!holes.every(inBounds)) return ['Holes need tile-aligned footprints inside the interior plan bounds.'];

  const problems: string[] = [];
  const kinds = kit?.appearance.roof.kinds;
  for (const { id, roof } of blocks)
    if (kinds && !kinds.includes(roof.kind)) problems.push(`The kit does not build ${roof.kind} roofs, as on block ${id}.`);
  const tiles = cells(massing);
  if (!tiles.size) return ['The holes leave no part of the blocks standing.'];
  const plan = floors[0]?.footprint;
  const interiorTileCount = plan ? Array.from({ length: building.depth }, (_, y) =>
    Array.from({ length: building.width }, (_, x) => plan.some((area) => insideArea(area, x, y))).filter(Boolean).length,
  ).reduce((sum, width) => sum + width, 0) : building.width * building.depth;
  if (tiles.size >= interiorTileCount) problems.push('The compact exterior must occupy fewer tiles than the interior.');
  if (blocks.length + holes.length !== new Set([...blocks, ...holes].map(({ id }) => id)).size)
    problems.push('Block and hole IDs must be unique.');
  for (const { id, x, width, widthRange } of blocks) {
    if (widthRange && (!widthRange.every(Number.isInteger) || widthRange[0] < 1 ||
      widthRange[0] > width || widthRange[1] < width || x + widthRange[1] > building.width))
      problems.push(`The width range for ${id} must include its current width and fit inside the plan bounds.`);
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

export function assembleExterior(building: Building, kit: ArchitectureKit): ShellPiece[] {
  const massing = building.massing!;
  const tiles = columns(massing, kit);
  const depth = Math.max(...massing.blocks.map((area) => area.y + area.depth));
  const roof: Surface = { vertices: [], tiles: [] };
  const deck: Surface = { vertices: [], tiles: [] };
  const wall: Surface = { vertices: [], tiles: [] };
  const gable: Surface = { vertices: [], tiles: [] };
  const base: Surface = { vertices: [], tiles: [] };
  const beam: Surface = { vertices: [], tiles: [] };
  const posts: Surface = { vertices: [], tiles: [] };
  const details: ShellPiece[] = [];
  const { pieces, facade, shadows, roof: look } = kit.appearance;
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
    const overhangs = roofOverhangs(tiles, x, y, look.overhang);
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
      append(roof, patch.map((p) => [p.x, value(plane, p), p.y - depth]), ([x, h, z]) =>
        [x, sideSlope && !plane.hipRunPerRise ? -z : h - z]);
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
        const panel = (surface: Surface, from: number, to: number, projection = 0, wrap = 0) => {
          if (from >= to) return;
          const heights = [left, right].map((p) => {
            const low = Math.max(value(lower, p), from);
            return [low, Math.max(low, Math.min(value(upper, p), to))];
          });
          if (heights.every(([lo, hi]) => hi - lo < epsilon)) return;
          const polygon: Vertex[] = [
            [left.x, heights[0][0], left.y - depth], [right.x, heights[1][0], right.y - depth],
            [right.x, heights[1][1], right.y - depth], [left.x, heights[0][1], left.y - depth],
          ];
          const flip = side === 'north' || side === 'east';
          const face = (vertices: Vertex[], endCap = false) => append(surface, flip ? vertices.reverse() : vertices,
            ([x, h, z]) => [Boolean(dx) !== endCap ? z : x, h]);
          const front = polygon.map(([x, h, z]): Vertex => [x + dx * projection, h, z + dy * projection]);
          if (wrap) for (const index of wrap < 0 ? [0, 3] : [1, 2]) {
            front[index][0] += wrap * Math.abs(dy) * projection;
            front[index][2] += wrap * Math.abs(dx) * projection;
          }
          face(front.slice());
          if (projection) {
            face([polygon[0], polygon[1], front[1], front[0]]);
            face([front[3], front[2], polygon[2], polygon[3]]);
            face([polygon[0], front[0], front[3], polygon[3]], true);
            face([front[1], polygon[1], polygon[2], front[2]], true);
          }
        };
        const plinth = pieces.foundation ? facade.plinthHeight : 0;
        // On south faces the plinth stands proud so its lit top shows. Elsewhere the game camera would show
        // the projection as a strip down the whole side.
        const plinthFront = dy > 0 ? facade.trimProjection + facade.plinthDepthPixels * pixel : 0;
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
          panel(posts, from, Math.min(postTop, corner.insideTop), facade.trimProjection);
          const wrap = cuts[i - 1] === 0 ? -1 : cuts[i] === 1 ? 1 : 0;
          panel(posts, Math.max(from, corner.outsideBase), postTop, facade.trimProjection, wrap);
          panel(wall, Math.max(from, corner.insideTop), Math.min(to, corner.outsideBase, postTop));
          panel(wall, Math.max(from, postTop), to);
        };
        const band = (from: number, to: number) => {
          if (from < plinth) panel(base, from, Math.min(to, plinth), plinthFront);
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
            panel(beam, Math.max(from, low), Math.min(to, high), facade.trimProjection);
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
  details.push(...eaveTrim(kit, tiles, depth), ...flatRoofEdges(massing, kit, tiles, depth), ...roofProps(building, kit, depth), ...gableDetails(building, kit, tiles, depth));
  const wallMaterial = pieces.wall || kit.geometry.find(({ id }) => id === 'exterior_wall')!.material;
  const surface = (id: string, geometry: Surface, material?: string, isRoof?: true): ShellPiece[] =>
    geometry.vertices.length ? [{ id, material, position: [0, 0, 0], surface: geometry, roof: isRoof, exteriorOnly: true }] : [];
  return [...surface('exterior-roof', roof, building.roof.material || pieces.roofMaterial, true),
    ...surface('exterior-deck', deck, wallMaterial, true),
    ...surface('exterior-gable', gable, kit.materials.some(({ id }) => id === pieces.gableFill) ? pieces.gableFill : wallMaterial),
    ...surface('exterior-wall', wall, wallMaterial),
    ...surface('exterior-wall-beam', beam, pieces.frame),
    ...surface('exterior-wall-posts', posts, pieces.frame),
    ...surface('exterior-base', base, pieces.foundation), ...details];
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
  const block = (material: string, along: number, up: number, out: number, size: [number, number, number], sill?: true) =>
    result.push({ id: 'exterior_wall', material, turn, sill, exteriorOnly: true, position: onFace(face, along, up, out),
      scale: [size[0] / wallWidth, size[1] / wallHeight, size[2] / wallThickness] });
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
    block(pieces.foundation, 0, 0, (stepFront - pixel) / 2, [stepWidth, bottom + 0.002, stepFront + pixel]);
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
    const surround = (left: number, right: number, up: number, height: number) =>
      block(trim, (left + right) / 2, up, (proud - pixel) / 2, [right - left, height, proud + pixel]);
    surround(-width / 2 - jamb, -width / 2, 0, top);
    surround(width / 2, width / 2 + jamb, 0, top);
    surround(-width / 2 - jamb, width / 2 + jamb, top, jamb);
    shadeBeside(-width / 2 - jamb, -1, 0, top, side);
    shadeBeside(width / 2 + jamb, 1, 0, top, side);
  }
  if (!door && stone && facade.sillHeightPixels) {
    const sill = width + facade.sillOverhangPixels * pixel;
    const height = facade.sillHeightPixels * pixel;
    const front = facade.trimProjection + facade.sillDepthPixels * pixel;
    block(trim, 0, bottom - height, (front - pixel) / 2, [sill, height + 0.002, front + pixel], true);
    shadeBelow(0, bottom - height, sill + pixel, shadows.sillPixels * pixel);
  }
  // The art's transparent bottom row drops below the threshold or sill.
  result.push({ id: art.id, sprite: true, turn, exteriorOnly: true, position: onFace(face, 0, bottom - pixel, -pixel) });
  // At the wall face, the arch's open top corners show the wall or the surround.
  result.push({ id: art.id, sprite: true, turn, exteriorOnly: true, position: onFace(face, 0, bottom - pixel + rise, 0.003),
    shoulders: framed ? trim : pieces.wall || kit.geometry.find(({ id }) => id === 'exterior_wall')!.material });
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
        top: head / pixel + (stone && door ? facade.jambDepthPixels + facade.jambWidthPixels + (dy > 0 ? 1 : 0) : 0),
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
    for (const { art, box } of decorations) {
      const [ax, ay] = art.anchorPixels;
      const along = (alongSign > 0 ? box.left : box.right) + alongSign * ax;
      result.push({ id: art.id, sprite: true, turn, exteriorOnly: true, position: position(along, box.top - ay - 1, 0.002) });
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
      const [, capHeight, capLength] = cap.sizeTiles;
      result.push({ id: cap.id, material: pieces.ridgeMaterial || roofMaterial, roof: true, ridge: true, exteriorOnly: true,
        position: [block.x + (alongY ? span : length) / 2, eave + roof.rise - capHeight * size / 2,
          block.y + (alongY ? length : span) / 2 - depth],
        scale: [size, size, length / capLength], turn: alongY ? undefined : 1 });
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
        for (const side of [-1, 1])
          result.push({ id: rake.id, roof: true, exteriorOnly: true, roll: -side * pitch,
            position: [block.x + span / 2 + side * run / 2, (low + eave + roof.rise) / 2 - board * 0.6,
              line + out * (look.overhang + look.rakeProjection) - depth],
            scale: [Math.hypot(run, eave + roof.rise - low) / beamLength, board / beamHeight, look.rakeDepth / beamDepth] });
      }
      const apex = Math.floor(block.x + span / 2);
      if (out > 0 && vent && vent.pixels[1] * pixel < roof.rise && !tiles.has(key(apex, line)))
        result.push({ id: vent.id, sprite: true, tint: facade.ventTint, exteriorOnly: true,
          position: [block.x + span / 2, eave + (roof.rise - vent.pixels[1] * pixel) / 3, line + 0.002 - depth] });
    }
  }
  return result;
}

/**
 * Where a tile's roof edge drops to the ground or into a hole, the roof runs on past the wall by `overhang`, with a
 * square at each outside corner. Flat roofs drop these patches, since their parapets stand at the edge instead.
 */
function roofOverhangs(tiles: Map<string, Tile>, x: number, y: number, overhang: number): Cell[][] {
  if (!overhang) return [];
  const open = (dx: number, dy: number) => !tiles.has(key(x + dx, y + dy));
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

/** A trim board under each south eave's overhang, from the wall to the roof's edge. */
function eaveTrim(kit: ArchitectureKit, tiles: Map<string, Tile>, depth: number): ShellPiece[] {
  const { roof: look, pieces } = kit.appearance;
  const trim = kit.geometry.find(({ id }) => id === pieces.eave);
  if (!trim || !look.eavePixels || !look.overhang) return [];
  const [trimWidth, trimHeight, trimLength] = trim.sizeTiles;
  const band = look.eavePixels / kit.pixelsPerTile;
  return [...tiles.values()].flatMap(({ x, y, planes }) => {
    const edge = { x: x + 0.5, y: y + 1 };
    const plane = exposed(planes, edge);
    // Only an eave: the roof falls towards the south edge, which drops to the ground or into a hole.
    if (tiles.has(key(x, y + 1)) || plane.y >= 0) return [];
    return [{ id: trim.id, roof: true as const, exteriorOnly: true as const, turn: 1,
      position: [edge.x, plane.eave - band, edge.y + look.overhang / 2 - depth] as ShellPiece['position'],
      scale: [look.overhang / trimWidth, band / trimHeight, 1 / trimLength] as ShellPiece['scale'] }];
  });
}
