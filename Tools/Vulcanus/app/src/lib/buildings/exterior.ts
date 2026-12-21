import type { Building, BuildingArea, BuildingBlock, BuildingMassing, CompassSide, WindowSize } from '../../types/building';
import type { ArchitectureKit, PieceBox, ShellPiece } from './architectureKit';
import { ROOF_PROP_CLEARANCE, windowArt } from './architectureKit';
import { insideArea, wallDirections } from './grid';
import { planSize } from './plan';
import { layoutWallAdornments } from './wallAdornments';
import { randomStream } from '../islandGeography';
import { stretchBoxes } from './stretch';
import { compoundWallProblems, compoundWallSegments, fenceRailBands, segmentCells } from './compoundWalls';
import { compoundWallStyle, standsOnTiles, type KitAppearance } from './kitAppearance';

type Cell = { x: number; y: number };
/** A roof plane over a tile, with its block's wall head and the heights where its upper storeys' floors start. */
type Plane = { x: number; y: number; offset: number; eave: number; girts: number[]; hipRunPerRise?: number; pickId?: string;
  eastWestGable?: boolean; shed?: boolean };
type Tile = Cell & { planes: Plane[][] };

const epsilon = 1e-7;
const key = (x: number, y: number) => `${x},${y}`;
const value = (plane: Plane, point: Cell) => plane.x * point.x + plane.y * point.y + plane.offset;
/** On screen, a rear roof course is this share of a front course's height. */
const REAR_COURSES = 0.6;
const ground: Plane ={ x: 0, y: 0, offset: 0, eave: 0, girts: [] };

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
  const pickId = block.feature ? `feature:${block.feature}` : `block:${block.id}`;
  return roofPlanes(block, height).map((plane) => ({ ...plane, eave: height, girts, pickId }));
}

function roofPlanes({ x, y, width, depth, roof }: BuildingBlock, height: number): Omit<Plane, 'eave' | 'girts'>[] {
  if (roof.kind === 'flat') return [{ x: 0, y: 0, offset: height }];
  if (roof.kind === 'shed') {
    // The roof falls from the opposite wall to the eave on `side`.
    const { dx, dy } = wallDirections.find(({ side }) => side === roof.side)!;
    const fall = roof.rise / (dx ? width : depth);
    const eave = dx > 0 ? x + width : dx < 0 ? x : dy > 0 ? y + depth : y;
    return [{ x: -dx * fall, y: -dy * fall, offset: height + (dx + dy) * fall * eave, shed: true }];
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
  if (roof.kind === 'gable') return roof.ridge === 'x' ? south.map((plane) => ({ ...plane, eastWestGable: true })) : east;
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

type ExteriorShape = Omit<BuildingMassing, 'entrance'>;

const inHole = ({ holes = [] }: ExteriorShape, x: number, y: number) => holes.some((hole) => insideArea(hole, x, y));

function cells(massing: ExteriorShape) {
  const tiles = new Map<string, Cell>();
  for (const { x: left, y: top, width, depth } of massing.blocks)
    for (let y = top; y < top + depth; y++)
      for (let x = left; x < left + width; x++)
        if (!inHole(massing, x, y)) tiles.set(key(x, y), { x, y });
  return tiles;
}

function columns(massing: ExteriorShape, kit: ArchitectureKit) {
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

export const exteriorTiles = (massing: ExteriorShape): Cell[] => [...cells(massing).values()];

/**
 * Every outside wall face of the shell: edges onto open ground, and edges where a taller block's wall rises above the
 * lower block in front of it. Without a kit, a block is taller when it has more storeys.
 */
export function exteriorWallFaces(massing: BuildingMassing): (Cell & { side: CompassSide })[] {
  const tiles = cells(massing);
  const storeys = (x: number, y: number) => tiles.has(key(x, y)) ? Math.max(...massing.blocks
    .filter((block) => insideArea(block, x, y)).map((block) => block.storeys)) : 0;
  return [...tiles.values()].flatMap(({ x, y }) => wallDirections
    .filter(({ dx, dy }) => storeys(x + dx, y + dy) < storeys(x, y))
    .map(({ side }) => ({ x, y, side })));
}

/** Where an opening sits: a tile's wall face, or with `halfStep` half a tile further along, on the line to the next. */
type OpeningSpot = Cell & { side: CompassSide; halfStep?: boolean };

/** The opening's centre along its wall in tiles: east on north and south walls, south on east and west walls. */
export const openingCentre = ({ x, y, side, halfStep }: OpeningSpot) =>
  (side === 'north' || side === 'south' ? x : y) + (halfStep ? 1 : 0.5);

/** The tiles a tile-wide span centred on the opening crosses, each with the ends of its part on the wall line. */
function openingSpan({ x, y, side, halfStep }: OpeningSpot) {
  const { dx, dy } = wallDirections.find((entry) => entry.side === side)!;
  const [ax, ay] = [Math.abs(dy), Math.abs(dx)];
  const part = (tx: number, ty: number, from: number, to: number) => {
    const start = { x: tx + Number(dx > 0), y: ty + Number(dy > 0) };
    return { tile: { x: tx, y: ty }, points: [from, to].map((t) => ({ x: start.x + ax * t, y: start.y + ay * t })) };
  };
  return halfStep ? [part(x, y, 0.5, 1), part(x + ax, y + ay, 0, 0.5)] : [part(x, y, 0, 1)];
}

/** How high the roof in front of a wall face reaches across the opening's span; 0 where it looks onto open ground. */
export function roofInFront(massing: BuildingMassing, kit: ArchitectureKit, spot: OpeningSpot) {
  const { dx, dy } = wallDirections.find((entry) => entry.side === spot.side)!;
  const tiles = columns(massing, kit);
  return Math.max(0, ...openingSpan(spot).flatMap(({ tile, points }) => {
    const front = tiles.get(key(tile.x + dx, tile.y + dy));
    return front ? points.map((point) => value(exposed(front.planes, point), point)) : [];
  }));
}

/** The lowest base height for a window on a wall face, clear of the roof in front with its sill. */
export function lowestWindowBase(massing: BuildingMassing, kit: ArchitectureKit, face: OpeningSpot) {
  const roof = roofInFront(massing, kit, face);
  if (!roof) return 0;
  const pixel = 1 / kit.pixelsPerTile;
  const surround = surroundPiece(kit, 'windowSurround');
  // A window's surround reaches as far below its foot as its lowest box; without one, its sill does.
  const below = surround ? Math.max(0, -Math.min(...surround.boxes.map(({ min }) => min[1])))
    : kit.appearance.members.sill.thickness * pixel;
  return Math.ceil((roof + below) / pixel - epsilon) * pixel;
}

/** The surround piece the kit lays round its doors or windows, with its stretch spans in tiles, or none. */
function surroundPiece(kit: ArchitectureKit, field: 'doorSurround' | 'windowSurround') {
  const piece = kit.geometry.find(({ id }) => id === kit.appearance.pieces[field]);
  if (!piece) return undefined;
  const tiles = ([from, to]: [number, number]): [number, number] => [from / kit.pixelsPerTile, to / kit.pixelsPerTile];
  return { boxes: piece.boxes!, across: tiles(piece.stretch!.x!), up: tiles(piece.stretch!.y!) };
}

/** A door stands on its surround's threshold, where the surround's span up starts. */
function stepRiser(kit: ArchitectureKit) {
  return surroundPiece(kit, 'doorSurround')?.up[0] ?? 0;
}

/**
 * The surround's boxes round an opening `width` wide whose art stands at `foot` and reaches `head`, in the opening's
 * own axes: along the wall from its centre, up from the ground and out of the wall face. A door's surround stands on
 * the ground, its step the box below the threshold; a window's hangs from the art's foot, its origin there. The span
 * across is laid across the art, and the span up keeps its start and ends at the art's head.
 */
function surroundAround(kit: ArchitectureKit, door: boolean, width: number, foot: number, head: number) {
  const surround = surroundPiece(kit, door ? 'doorSurround' : 'windowSurround');
  if (!surround) return undefined;
  const boxes = stretchBoxes(surround.boxes, { x: { span: surround.across, to: [-width / 2, width / 2] },
    y: { span: surround.up, to: [surround.up[0], head - foot] } })
    .map(({ material, min, max }): PieceBox => ({ material, min: [min[0], min[1] + foot, min[2]], max: [max[0], max[1] + foot, max[2]] }));
  const threshold = surround.up[0] + 1 / kit.pixelsPerTile;
  const isStep = (box: PieceBox) => door && box.min[1] < epsilon && box.max[1] <= threshold;
  return { boxes, threshold: surround.up[0], step: boxes.find(isStep), frame: boxes.filter((box) => !isStep(box)) };
}

/** Every exterior opening. Doors stand on the step; only the entrance carries the entrance adornments. */
type ExteriorOpening = { id: string; x: number; y: number; side: CompassSide; bottom: number; pickId?: string } &
  ({ size: WindowSize } | { entrance?: true });
const openingsOf = (massing: BuildingMassing, kit?: ArchitectureKit): ExteriorOpening[] => {
  const { entrance, doors = [], windows = [] } = massing;
  const bottom = kit ? stepRiser(kit) : 0;
  const pinned: ExteriorOpening[] = [
    { ...entrance, bottom, entrance: true, pickId: `entrance:${entrance.id}` },
    ...doors.map((door) => ({ ...door, bottom, pickId: `door:${door.id}` })),
    ...windows.map((window) => ({ ...window, pickId: window.feature ? `feature:${window.feature}` : `window:${window.id}` })),
  ];
  return kit ? [...pinned, ...facadeWindows(massing, kit, pinned)] : pinned;
};

/**
 * The windows the kit's facade rules add: each wall run is cut into bays of about the kit's bay width, and the last
 * matching rule of each bay and storey puts a window at its centre, unless a pinned opening stands in the bay. The
 * window sits one tile above its floor, or clear of the roof in front, and is left out when its art would not fit
 * under the storey's head or the kit has none for its size.
 */
function facadeWindows(massing: BuildingMassing, kit: ArchitectureKit, pinned: ExteriorOpening[]) {
  const { width: bayWidth, windows: rules } = kit.appearance.bays;
  const result: ExteriorOpening[] = [];
  if (!rules.length) return result;
  const [wall, slab] = storeyHeights(kit);
  const storeysAt = (x: number, y: number) => inHole(massing, x, y) ? 0 : Math.max(0, ...massing.blocks
    .filter((block) => insideArea(block, x, y)).map((block) => block.storeys));
  const faces = exteriorWallFaces(massing).map((face) => {
    const { dx, dy } = wallDirections.find(({ side }) => side === face.side)!;
    return { ...face, dx, dy, line: dx ? face.x : face.y, at: dx ? face.y : face.x };
  }).sort((a, b) => a.side.localeCompare(b.side) || a.line - b.line || a.at - b.at);
  type Face = typeof faces[number];
  const runs: Face[][] = [];
  for (const face of faces) {
    const last = runs[runs.length - 1]?.at(-1);
    if (last && last.side === face.side && last.line === face.line && last.at + 1 === face.at &&
      inHole(massing, last.x + last.dx, last.y + last.dy) === inHole(massing, face.x + face.dx, face.y + face.dy))
      runs[runs.length - 1].push(face);
    else runs.push([face]);
  }
  for (const run of runs) {
    const { side, dx, dy } = run[0];
    const role = wallRole(side, massing.entrance.side, inHole(massing, run[0].x + dx, run[0].y + dy));
    const count = Math.max(1, Math.round(run.length / bayWidth));
    for (let bay = 0; bay < count; bay++) {
      const from = Math.round(bay * run.length / count);
      const to = Math.round((bay + 1) * run.length / count);
      const width = to - from;
      if (width < 1) continue;
      const first = run[from].at;
      const centre = first + width / 2;
      const taken = pinned.some((opening) => opening.side === side && (dx ? opening.x : opening.y) === run[0].line &&
        Math.abs(openingCentre(opening) - centre) < width / 2 + 0.5);
      if (taken) continue;
      const entrance = pinned.some((opening) => 'entrance' in opening && opening.side === side &&
        (dx ? opening.x : opening.y) === run[0].line && Math.abs(openingCentre(opening) - centre) < width / 2 + 0.5);
      const kind = entrance ? 'entrance' : bay === 0 || bay === count - 1 ? 'edge' : 'middle';
      // An odd-width bay centres on its middle tile; an even one on the line between its two middle tiles.
      const middle = run[from + Math.floor((width - 1) / 2)];
      const halfStep = width % 2 === 0 || undefined;
      const spot = { x: middle.x, y: middle.y, side, ...(halfStep && { halfStep }) };
      const lowest = lowestWindowBase(massing, kit, spot);
      const inFront = storeysAt(middle.x + dx, middle.y + dy);
      for (let storey = Math.max(0, inFront); storey < storeysAt(middle.x, middle.y); storey++) {
        const rule = [...rules].reverse().find((entry) => entry.walls.includes(role) &&
          (!entry.storeys.length || entry.storeys.includes(storey)) && entry.bays.includes(kind));
        if (!rule) continue;
        const art = windowArt(kit, rule.size);
        const floor = storey * (wall + slab);
        const bottom = Math.max(floor + 1, lowest);
        if (!art || bottom + art.pixels[1] / kit.pixelsPerTile > floor + wall - epsilon) continue;
        result.push({ id: `facade-${result.length + 1}`, ...spot, size: rule.size, bottom, pickId: `facade-window-rule:${rule.id}` });
      }
    }
  }
  return result;
}

/**
 * How high a door's stone surround or a window's lintel reaches, as `dressOpening` builds it, and how far it stands
 * out from the wall face.
 */
function openingTrim(kit: ArchitectureKit, opening: ExteriorOpening, art: { pixels: [number, number] }) {
  const { pieces, members: { lintel } } = kit.appearance;
  const pixel = 1 / kit.pixelsPerTile;
  const head = opening.bottom + (art.pixels[1] - 1) * pixel;
  // The game camera draws depth upwards, so trim on a south face is lifted a pixel.
  const rise = opening.side === 'south' ? pixel : 0;
  const door = !('size' in opening);
  const frame = surroundAround(kit, door, art.pixels[0] * pixel, door ? 0 : opening.bottom, head)?.frame;
  if (frame?.length)
    return { top: Math.max(...frame.map(({ max }) => max[1])), out: Math.max(...frame.map(({ max }) => max[2])) };
  if (door) return { top: head, out: 0 };
  if (!pieces.lintel || !lintel.thickness) return { top: head, out: 0 };
  return { top: head + rise + lintel.thickness * pixel, out: lintel.projection * pixel };
}

/**
 * An opening's art: a wall sprite, or for a door a piece painted by hand. A painted piece is measured as a sprite is,
 * whose bottom pixel row is transparent and drops below the threshold.
 */
function openingArt(kit: ArchitectureKit, opening: ReturnType<typeof openingsOf>[number]) {
  if ('size' in opening) return windowArt(kit, opening.size);
  const { door } = kit.appearance.pieces;
  const sprite = kit.sprites.find(({ id, placement }) => id === door && placement === 'wall');
  if (sprite) return sprite;
  const painted = kit.geometry.find(({ id, texture }) => id === door && texture);
  return painted && { id: painted.id, painted: true as const,
    pixels: [Math.round(painted.sizeTiles[0] * kit.pixelsPerTile), Math.round(painted.sizeTiles[1] * kit.pixelsPerTile) + 1] as [number, number] };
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
  // Said before the blocks are checked, as a feature between tiles stamps its block there.
  const offTiles = (massing.features ?? []).filter(({ module, x, y }) => {
    const found = kit?.appearance.modules.find((entry) => entry.id === module);
    return found && standsOnTiles(found) && !(Number.isInteger(x) && Number.isInteger(y));
  });
  if (offTiles.length) return offTiles.map(({ id }) => `Feature ${id} stamps a block or windows, so it stands on whole tiles.`);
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
  for (const { id, module } of massing.features ?? []) {
    const found = kit?.appearance.modules.find((entry) => entry.id === module);
    if (kit && !found) problems.push(`The kit has no module ${module}, placed as ${id}.`);
  }
  const tiles = cells(massing);
  if (!tiles.size) return ['The holes leave no part of the blocks standing.'];
  problems.push(...compoundWallProblems(massing, (cell) => tiles.has(key(cell.x, cell.y))));
  if (kit) for (const { id, fence } of massing.walls ?? [])
    if (!compoundWallStyle(kit.appearance, fence)) problems.push(`Wall ${id} uses missing fence style ${fence}.`);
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
  const faces = new Set(exteriorWallFaces(massing).map(({ x, y, side }) => `${x},${y},${side}`));
  const occupied = new Map<string, { from: number; to: number; lo: number; hi: number }[]>();
  const openings = openingsOf(massing, kit);
  const planes = kit && columns(massing, kit);
  if (openings.length !== new Set(openings.map(({ id }) => id)).size)
    problems.push('Exterior opening IDs must be unique.');
  for (const opening of openings) {
    const { dx, dy } = wallDirections.find(({ side }) => side === opening.side)!;
    const span = openingSpan(opening);
    const open = span.every(({ tile }) => tiles.has(key(tile.x, tile.y)) && !tiles.has(key(tile.x + dx, tile.y + dy)));
    const raised = 'size' in opening && !open && span.every(({ tile }) => faces.has(`${tile.x},${tile.y},${opening.side}`));
    if (!open && !raised)
      problems.push('size' in opening
        ? `Exterior window ${opening.id} must face an open tile or a wall rising above a lower block.`
        : `Exterior opening ${opening.id} must face an open tile.`);
    else if (raised && kit && opening.bottom < lowestWindowBase(massing, kit, opening) - epsilon)
      problems.push(`Exterior window ${opening.id} sits below the roof in front of it.`);
    else if (!Number.isFinite(opening.bottom) || opening.bottom < 0)
      problems.push(`Exterior opening ${opening.id} needs a nonnegative base height.`);
    else if (kit && planes) {
      const sprite = openingArt(kit, opening);
      if (!sprite) {
        problems.push(`Exterior opening ${opening.id} needs a matching wall sprite in the kit.`);
        continue;
      }
      const top = opening.bottom + (sprite.pixels[1] - 1) / kit.pixelsPerTile;
      // Its surround or lintel stands proud of the wall, under a roof that may fall away in front of it.
      const trim = openingTrim(kit, opening, sprite);
      const under = (height: number, out: number) => span.every(({ tile, points }) => points.every((point) => {
        const at = { x: point.x + dx * out, y: point.y + dy * out };
        return height <= value(exposed(planes.get(key(tile.x, tile.y))!.planes, at), at) + epsilon;
      }));
      if (!under(top, 0) || !under(trim.top, trim.out))
        problems.push(`Exterior opening ${opening.id} does not fit under the roof.`);
      // Openings overlap where their art's spans along the same wall line and their heights both overlap.
      const line = `${opening.side},${dx ? opening.x : opening.y}`;
      const half = Math.min(1 - 2 / kit.pixelsPerTile, (sprite.pixels[0] - 2) / kit.pixelsPerTile) / 2;
      const along: [number, number] = [openingCentre(opening) - half, openingCentre(opening) + half];
      const placed = occupied.get(line) ?? [];
      if (placed.some(({ from, to, lo, hi }) => along[0] < to && along[1] > from && opening.bottom < hi && top > lo))
        problems.push(`Exterior openings overlap at (${opening.x}, ${opening.y}).`);
      occupied.set(line, [...placed, { from: along[0], to: along[1], lo: opening.bottom, hi: top }]);
    }
  }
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

// Keep joined surfaces in the same mesh for inking, but record which triangles came from a feature.
function markPickRange(surface: Surface, start: number, id: string | undefined) {
  const end = surface.vertices.length / 3;
  if (!id || start === end) return;
  const ranges = surface.pickRanges ??= [];
  const previous = ranges.at(-1);
  if (previous?.id === id && previous.to === start) previous.to = end;
  else ranges.push({ from: start, to: end, id });
}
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
export type Ring = { border: number; tile: [number, number] };

/** The border ring and repeating tile of a bordered material, in pixels. */
export function ringOf(kit: ArchitectureKit, material: string): Ring | undefined {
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

/** The edges of a box's faces that carry the border: those not wholly against a face of another box. */
function openEdges(box: PieceBox, boxes: PieceBox[]): Edges {
  const against = (axis: 0 | 1, side: 'min' | 'max') => boxes.some((other) => other !== box &&
    Math.abs(side === 'max' ? other.min[axis] - box.max[axis] : other.max[axis] - box.min[axis]) < epsilon &&
    [0, 1, 2].every((k) => k === axis || (other.min[k] <= box.min[k] + epsilon && other.max[k] >= box.max[k] - epsilon)));
  return { left: !against(0, 'min'), right: !against(0, 'max'), bottom: !against(1, 'min'), top: !against(1, 'max') };
}

type Vector = [number, number, number];
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * A bordered trim box: from its bottom-centre `base`, `length` along `along` (starting at `start` in the member's own
 * run), `height` along `up` and `thickness` either side of `base` along `out`, the unit direction it faces. Its front
 * and top are mapped as the game camera sees a beam: the front's bottom and the top's back edge are the member's edges.
 */
export function appendTrimBox(surface: Surface, ring: Ring, pixelsPerTile: number, base: Vector, along: Vector, up: Vector,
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

/** A cross-section drawn in Blender: points across and up from where it sits, in tiles, from its outer end. */
type Profile = [number, number][];

/** How wide a drawn profile is, across. */
const widthOf = (profile: Profile) =>
  Math.max(...profile.map(([out]) => out)) - Math.min(...profile.map(([out]) => out));

/** A drawn profile scaled evenly by `scale`, each point with its distance along the profile. */
function sweptProfile(profile: Profile, scale: number): ProfilePoint[] {
  let t = 0;
  return profile.map(([out, up], index) => {
    if (index) t += Math.hypot(out - profile[index - 1][0], up - profile[index - 1][1]) * scale;
    return { out: out * scale, up: up * scale, t };
  });
}

/** The drawn profile a kit names, if it names one its manifest has. */
const profileOf = (kit: ArchitectureKit, id: string): Profile | undefined =>
  kit.profiles.find((profile) => profile.id === id)?.points;

/**
 * A roof's rolled edge from `from` to `to`: the kit's roll profile, scaled to `thickness` across, swept along the edge
 * with its origin on it. `out` points level, away from the roof.
 */
function appendRoll(surface: Surface, ring: Ring, pixelsPerTile: number, from: Vertex, to: Vertex, out: Vector,
  roll: Profile, thickness: number, start: number) {
  const length = Math.hypot(...[0, 1, 2].map((k) => to[k] - from[k]));
  const along = [0, 1, 2].map((k) => (to[k] - from[k]) / length) as Vector;
  const cross = [out[1] * along[2] - out[2] * along[1], out[2] * along[0] - out[0] * along[2],
    out[0] * along[1] - out[1] * along[0]] as Vector;
  const up = (cross[1] < 0 ? cross.map((value) => -value) : cross) as Vector;
  const base = [0, 1, 2].map((k) => (from[k] + to[k]) / 2) as Vector;
  appendRidgeProfile(surface, ring, pixelsPerTile, base, along, up, out, length,
    sweptProfile(roll, thickness / widthOf(roll)), true, start);
}

/** A point of a ridge's cross-section: across it, above its base, and its distance round the profile. */
type ProfilePoint = { out: number; up: number; t: number };

/**
 * A ridge member of the given cross-section, run `length` along `along` from its centre `base`, its first profile
 * point on the `out` side. With `continuousGrain` its ends are cut square; otherwise each end tapers in as the
 * profile rises, so a round profile domes and a flat one slopes. `start` shifts its texels along, in tiles, so pieces
 * laid end to end continue each other.
 */
function appendRidgeProfile(surface: Surface, ring: Ring, pixelsPerTile: number, base: Vector, along: Vector,
  up: Vector, out: Vector, length: number, profile: ProfilePoint[], continuousGrain = false, start = 0) {
  const height = Math.max(...profile.map((p) => p.up));
  const halfWidth = Math.max(...profile.map((p) => Math.abs(p.out)));
  const point = (a: number, { out: o, up: u }: ProfilePoint): Vertex =>
    [0, 1, 2].map((k) => base[k] + a * along[k] + o * out[k] + u * up[k]) as Vertex;
  // On a tapered end the sides stop short of the crown by how far they sit below it.
  const reach = (index: number) => length / 2 - (continuousGrain ? 0 : height - profile[index].up);
  const places = new Map<Vertex, [number, number]>();
  const at = (end: -1 | 1, index: number) => {
    const a = end * reach(index);
    const vertex = point(a, profile[index]);
    places.set(vertex, [(a + length / 2 + start) * pixelsPerTile, profile[index].t * pixelsPerTile]);
    return vertex;
  };
  const extent: Extent = { s: [start * pixelsPerTile, (start + length) * pixelsPerTile], t: [0, profile.at(-1)!.t * pixelsPerTile] };
  for (let i = 0; i < profile.length - 1; i++)
    appendSliced(surface, [at(-1, i), at(1, i), at(1, i + 1), at(-1, i + 1)], (vertex) => places.get(vertex)!,
      extent, { bottom: true, top: true }, ring, continuousGrain);
  // Each end in its own coordinates: across the member and up it, outlined round its profile but not along the ridge.
  const across = (vertex: Vertex): [number, number] => {
    const offset = vertex.map((value, k) => value - base[k]) as Vector;
    return [(dot(offset, out) + halfWidth) * pixelsPerTile, dot(offset, up) * pixelsPerTile];
  };
  const end: Extent = { s: [0, 2 * halfWidth * pixelsPerTile], t: [0, height * pixelsPerTile] };
  for (const side of [-1, 1] as const) {
    const face = profile.map((p, index) => point(side * reach(index), p));
    const edges = continuousGrain ? {} : { left: true, right: true, top: true };
    appendSliced(surface, side < 0 ? face.reverse() : face, across, end, edges, ring, continuousGrain);
  }
}

/** The pieces the modules of the massing's features stand, such as columns or a balcony. */
type Module = KitAppearance['modules'][number];

function placedModulePieces(module: Module, origin: Cell, depth: number, feature?: string): ShellPiece[] {
  return module.pieces.map(({ piece, x, y, up = 0, turn = 0 }): ShellPiece => ({
    id: piece, position: [origin.x + x, up, origin.y + y - depth], turn, exteriorOnly: true,
    ...(feature && { pickId: `feature:${feature}` }),
  }));
}

function featurePieces(massing: ExteriorShape, kit: ArchitectureKit, depth: number): ShellPiece[] {
  return (massing.features ?? []).flatMap((feature) => {
    const module = kit.appearance.modules.find(({ id }) => id === feature.module)!;
    return placedModulePieces(module, feature, depth, feature.id);
  });
}

export function assembleExterior(building: Building, sourceKit: ArchitectureKit): ShellPiece[] {
  const kit = kitForBuilding(building, sourceKit);
  const massing = building.massing!;
  return assembleExteriorShape(massing, kit, openingsOf(massing, kit), building.id,
    building.roof.material || kit.appearance.pieces.roofMaterial, building);
}

export function moduleExteriorShape(module: Module): ExteriorShape {
  const { id, width, depth, storeys, height, roof } = module;
  return module.open ? { blocks: [] } : {
    blocks: [{ id, x: 0, y: 0, width, depth, storeys, height, roof }],
    windows: module.windows,
  };
}

/** A module has its authored openings and pieces. Building-wide façade rules depend on where it is placed. */
export function assembleModuleExterior(module: Module, kit: ArchitectureKit): ShellPiece[] {
  const shape = moduleExteriorShape(module);
  const pieces = placedModulePieces(module, { x: 0, y: 0 }, module.depth).map((piece, index) =>
    ({ ...piece, pickId: `piece:${module.pieces[index].id}` }));
  if (module.open) return pieces;
  return [
    ...assembleExteriorShape(shape, kit, module.windows, module.id, kit.appearance.pieces.roofMaterial),
    ...pieces,
  ];
}

function assembleExteriorShape(massing: ExteriorShape, kit: ArchitectureKit, authoredOpenings: ExteriorOpening[],
  id: string, roofMaterial: string, building?: Building): ShellPiece[] {
  const tiles = columns(massing, kit);
  const depth = Math.max(...massing.blocks.map((area) => area.y + area.depth));
  const roof: Surface = { vertices: [], tiles: [] };
  const valleys: Surface = { vertices: [], tiles: [] };
  const deck: Surface = { vertices: [], tiles: [] };
  const wall: Surface = { vertices: [], tiles: [] };
  const gable: Surface = { vertices: [], tiles: [] };
  const { pieces, members, shadows, roof: look } = kit.appearance;
  const roofAsset = kit.materials.find(({ id }) => id === roofMaterial);
  const verticalCourses = roofAsset?.verticalCourses;
  const fallLine = roofAsset?.fallLine;
  // Thatch rolls over its edges in the kit's roll profile.
  const roll = roofAsset?.edges === 'rolled' ? profileOf(kit, pieces.rollProfile) : undefined;
  const hipEdges = new Map<Plane, Map<Plane, [Cell, Cell][]>>();
  const shade = randomStream(0, `${id}/roof-shade`)() * look.shadeVariation / 100;
  const roofTint = (light: number) => {
    const channel = Math.round(255 * (1 - shade) * light).toString(16).padStart(2, '0');
    return `#${channel.repeat(3)}`;
  };
  const baseRing = ringOf(kit, pieces.foundation);
  const base: Surface = { vertices: [], tiles: [], ...(baseRing && { texels: true as const }) };
  const frameRing = ringOf(kit, pieces.frame);
  const postMaterial = pieces.cornerPost || pieces.frame;
  const postRing = ringOf(kit, postMaterial);
  const beam: Surface = { vertices: [], tiles: [], ...(frameRing && { texels: true as const }) };
  const posts: Surface = { vertices: [], tiles: [], ...(postRing && { texels: true as const }) };
  const trimRing = ringOf(kit, pieces.trim);
  const flashing: Surface = { vertices: [], tiles: [], texels: true };
  const cornerStones: Surface = { vertices: [], tiles: [], texels: true };
  const beamEnd = kit.sprites.find(({ id, placement }) => id === pieces.beamEnd && placement === 'wall');
  const details: ShellPiece[] = [];
  const pixel = 1 / kit.pixelsPerTile;
  const postWidth = postMaterial ? Math.min(0.5, members.cornerPost.thickness * pixel) : 0;
  const [, slab] = storeyHeights(kit);
  const openings = authoredOpenings.map((opening) => {
    const art = openingArt(kit, opening);
    if (!art) throw new Error(`Exterior opening ${opening.id} needs a matching wall sprite in the kit.`);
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
      if (plane.hipRunPerRise) collectHipEdges(hipEdges, plane, planes.find((group) => group.includes(plane))!, patch);
      const sideSlope = Math.abs(plane.x) > Math.abs(plane.y);
      const outside = center.x < x || center.x > x + 1 || center.y < y || center.y > y + 1;
      if (outside && !plane.x && !plane.y) continue;
      if (!plane.x && !plane.y) {
        const start = deck.vertices.length / 3;
        append(deck, patch.map((p) => [p.x, plane.offset, p.y - depth]), ([x, , z]) => [x, -z]);
        markPickRange(deck, start, plane.pickId);
        continue;
      }
      // Courses run up the slope as the game camera sees it. Every hip slope uses that rule, so the courses on both
      // sides of each hip line meet.
      // On a gable's side slope the tiles run down the slope, so their rows meet the other slope's in a chevron at
      // the ridge: across the rows is north to south, along them the run towards the ridge.
      const uv = ([x, h, z]: Vertex): [number, number] => {
        // Run the drawn courses along the long eave. Mapping the other axis along the
        // roof surface lets the back rows compress naturally in the game camera.
        if (plane.eastWestGable && verticalCourses) {
          // A visible rear slope shows far fewer pixels per course than the front. Its courses keep at least a set
          // share of the front's height on screen, so they still read as tiles.
          const slope = Math.abs(plane.y);
          const share = (1 - slope) / (1 + slope);
          const rear = plane.y > 0 && slope < 1 ? share / Math.max(REAR_COURSES, share) : 1;
          return [-z * Math.hypot(1, plane.y) * 1.5 * rear, x * 0.8];
        }
        return sideSlope && (!plane.hipRunPerRise || fallLine) ? [z, h / Math.abs(plane.x)] : [x, h - z];
      };
      const cover = (surface: Surface, points: Cell[]) => {
        const start = surface.vertices.length / 3;
        append(surface, points.map((p) => [p.x, value(plane, p), p.y - depth]), uv);
        markPickRange(surface, start, plane.pickId);
      };
      let field = patch;
      // Within each clipped patch the active face of every block is constant. Shade only the
      // narrow strip where another pitched block meets this one, using the same roof texels.
      for (const group of planes) {
        if (!shadows.contactOpacity || group.includes(plane)) continue;
        const other = exposed([group], center);
        if (!other.x && !other.y) continue;
        const gradient = Math.hypot(plane.x - other.x, plane.y - other.y);
        if (gradient < epsilon) continue;
        const gap = (p: Cell) => value(plane, p) - value(other, p) - pixel * gradient;
        if (!field.some((p) => gap(p) < -epsilon)) continue;
        const [strip, rest] = split(field, gap);
        cover(valleys, strip);
        field = rest ?? [];
        if (!field.length) break;
      }
      cover(roof, field);
    }

    for (const { side, dx, dy, turn } of wallDirections) {
      const neighbour = tiles.get(key(x + dx, y + dy));
      const other = neighbour?.planes ?? [];
      const a = { x: x + (dx > 0 ? 1 : 0), y: y + (dy > 0 ? 1 : 0) };
      const b = { x: a.x + Math.abs(dy), y: a.y + Math.abs(dx) };
      const breaks = new Set([0, 1]);
      // The floor joists run north to south, every other tile, so their round ends show on the front and back walls
      // at each upper floor's slab, as the kit's beam end sprite.
      // TODO: the beam_end art doesn't land yet, so no kit uses it; redraw it before turning it back on.
      if (dy && beamEnd && x % 2 === 0) {
        const mid = mix(a, b, 0.5);
        const size = (beamEnd.pixels[1] - 1) * pixel;
        const top = exposed(planes, mid);
        for (const girt of top.girts) {
          // Whole pixels, so the art lands on the game camera's pixel grid.
          const bottom = Math.round((girt + (slab - size) / 2) / pixel) * pixel;
          if (bottom < value(exposed(other, mid), mid) || bottom + size > value(top, mid)) continue;
          // The art's transparent bottom row drops below the end.
          details.push({ id: beamEnd.id, sprite: true, turn, exteriorOnly: true,
            position: [mid.x, bottom - pixel, mid.y - depth + dy * 0.003] });
          // A short shadow tucked under the end, no wider than its curve.
          if (shadows.contactOpacity) {
            const shade = 2 * pixel;
            details.push({ id: 'contact_shadow', turn, exteriorOnly: true,
              contactShadow: [(beamEnd.pixels[0] - 2) * pixel, shade],
              position: [mid.x, bottom - shade / 2, mid.y - depth + dy * 0.002] });
          }
        }
      }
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
      // A dressed stone at the foot of each outside corner of a front wall, flush with the plinth's face and rising a
      // few pixels above it, as wide as it is tall and wrapping round the corner. Like the plinth it has no outline at
      // its foot, where the ground's contact line already runs.
      const plinthHeight = pieces.foundation ? members.plinth.thickness * pixel : 0;
      const faceMid = mix(a, b, 0.5);
      const exposedFace = value(exposed(planes, faceMid), faceMid) > value(exposed(other, faceMid), faceMid) + epsilon;
      if (dy > 0 && plinthHeight && trimRing && exposedFace) for (const end of [0, 1] as const) {
        if (cornerHeights(end ? b : a, end ? 1 : -1).outsideBase > epsilon) continue;
        const size = plinthHeight + 3 * pixel;
        // A hair proud of the plinth's face, so the plinth's outline behind it can't show through.
        const projection = plinthProjection(kit, dy) + 0.002;
        const [s0, s1] = end ? [1 - size, 1 + projection] : [-projection, size];
        const middle = mix(a, b, (s0 + s1) / 2);
        appendTrimBox(cornerStones, trimRing, kit.pixelsPerTile, [middle.x, 0, middle.y + projection / 2 - depth],
          [b.x - a.x, 0, b.y - a.y], [0, 1, 0], [0, 0, 1], [s1 - s0, size, projection], a.x + s0,
          { left: true, right: true, top: true });
      }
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
      // Openings whose art reaches into this tile's face, with their centres from the face's start.
      const gaps = openings.filter((opening) => opening.side === side && (dx ? opening.x === x : opening.y === y))
        .map((opening) => ({ ...opening, centre: openingCentre(opening) - (dx ? y : x) }))
        .filter(({ centre, width }) => Math.abs(centre - 0.5) < 0.5 + width / 2 - epsilon)
        .sort((left, right) => left.bottom - right.bottom);
      for (const { centre, width } of gaps)
        for (const cut of [centre - width / 2, centre + width / 2]) if (cut > epsilon && cut < 1 - epsilon) breaks.add(cut);

      const cuts = [...breaks].sort((a, b) => a - b);
      for (let i = 1; i < cuts.length; i++) {
        // Cuts from different sources can differ by rounding alone, leaving no wall between them.
        if (cuts[i] - cuts[i - 1] <= epsilon) continue;
        const left = mix(a, b, cuts[i - 1]);
        const right = mix(a, b, cuts[i]);
        const center = mix(left, right, 0.5);
        const upper = exposed(planes, center);
        const lower = exposed(other, center);
        if (value(upper, center) <= value(lower, center) + epsilon) continue;
        // Where a wall stands on a lower roof, a stone flashing covers the joint, so the tiles it cuts don't show.
        // As thick as the coping.
        if (neighbour && trimRing && members.coping.thickness) {
          const band = members.coping.thickness * pixel;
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
          // Trim standing proud stays under a roof that falls towards it, such as a side eave's overhang: a little
          // below it, so its top doesn't fight the roof for the same depth and show through.
          const front = quad(ahead, ahead.map((p) => {
            const [low, high] = heights(p);
            return [low, high >= value(upper, p) - epsilon ? Math.max(low, high - pixel / 4) : high];
          }));
          const placed = [...polygon, ...front].map(place);
          const extent: Extent = {
            s: [Math.min(...placed.map(([s]) => s)), Math.max(...placed.map(([s]) => s))],
            t: [Math.min(...placed.map(([, t]) => t)), Math.max(...placed.map(([, t]) => t))],
          };
          const face = (vertices: Vertex[], endCap = false) => {
            const ring = surface === base ? baseRing : surface === posts ? postRing : surface === beam ? frameRing : undefined;
            if (ring) appendSliced(surface, vertices, place, extent, edges, ring);
            else append(surface, flip ? vertices.reverse() : vertices, ([x, h, z]) => [Boolean(dx) !== endCap ? z : x, h]);
          };
          const start = surface.vertices.length / 3;
          face(front.slice());
          if (projection) {
            face([polygon[0], polygon[1], front[1], front[0]]);
            face([front[3], front[2], polygon[2], polygon[3]]);
            // End faces only where the member ends; at a seam inside a run, a roof clipping it would show a sliver.
            if (edges.left) face([polygon[0], front[0], front[3], polygon[3]], true);
            if (edges.right) face([front[1], polygon[1], polygon[2], front[2]], true);
          }
          markPickRange(surface, start, upper.pickId);
        };
        const plinth = pieces.foundation ? members.plinth.thickness * pixel : 0;
        const plinthFront = plinthProjection(kit, dy);
        const beamHeight = members.wallBeam.thickness * pixel;
        const beamBottom = Math.max(plinth, upper.eave - beamHeight);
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
          const postFront = members.cornerPost.projection * pixel;
          panel(posts, from, Math.min(postTop, corner.insideTop), postFront, 0, sides);
          const wrap = cuts[i - 1] === 0 ? -1 : cuts[i] === 1 ? 1 : 0;
          panel(posts, Math.max(from, corner.outsideBase), postTop, postFront, wrap, sides);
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
          const beams = pieces.frame && beamHeight
            ? [...upper.girts.map((top) => [top - beamHeight, top + slab]), [beamBottom, upper.eave]]
              .filter(([low, high]) => high > low && low >= plinth)
            : [];
          let cursor = Math.max(from, plinth);
          for (const [low, high] of beams) {
            plaster(cursor, Math.min(to, low));
            panel(beam, Math.max(from, low), Math.min(to, high), members.wallBeam.projection * pixel, 0, {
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
          if (Math.abs(middle - gap.centre) >= gap.width / 2) continue;
          band(bottom, gap.bottom);
          bottom = gap.head;
        }
        band(bottom, Infinity);
      }
    }
  }
  for (const opening of openings) {
    const tile = tiles.get(key(opening.x, opening.y));
    const frame = faceFrame(opening, depth);
    const pickId = opening.pickId ?? (tile && exposed(tile.planes, frame.center).pickId);
    const dressed = dressOpening(kit, frame, opening);
    details.push(...(pickId ? dressed.map((piece) => ({ ...piece, pickId })) : dressed));
  }
  if (building) details.push(...adornWalls(building, kit, tiles, openings, depth));
  details.push(...eaveTrim(kit, tiles, depth, roll), ...eaveFrieze(massing, kit, tiles, depth),
    ...sideEaveBoards(kit, tiles, depth, roll),
    ...flatRoofEdges(massing, kit, tiles, depth, building?.furnishingSeed ?? 0), ...(building ? roofProps(building, kit, depth) : []),
    ...compoundWallPieces(massing, kit, depth),
    ...pitchedRoofDetails(massing.blocks, roofMaterial, kit, tiles, depth, hipEdges), ...featurePieces(massing, kit, depth));
  const wallMaterial = pieces.wall || kit.geometry.find(({ id }) => id === 'exterior_wall')!.material!;
  const surface = (id: string, geometry: Surface, material?: string, extra?: Partial<ShellPiece>): ShellPiece[] =>
    geometry.vertices.length ? [{ id, material, position: [0, 0, 0], surface: geometry, exteriorOnly: true, ...extra }] : [];
  return [...surface('exterior-roof', roof, roofMaterial, { roof: true, tint: roofTint(1) }),
    ...surface('exterior-valley', valleys, roofMaterial, { roof: true, tint: roofTint(1 - shadows.contactOpacity * 0.5) }),
    ...surface('exterior-deck', deck, pieces.deck || wallMaterial, { roof: true }),
    ...surface('exterior-gable', gable, kit.materials.some(({ id }) => id === pieces.gableFill) ? pieces.gableFill : wallMaterial),
    ...surface('exterior-wall', wall, wallMaterial),
    // Trim tops catch the light even under the house's own shadow, so a ledge doesn't read as a second outline.
    ...surface('exterior-wall-beam', beam, pieces.frame, { sunlit: true }),
    ...surface('exterior-wall-posts', posts, postMaterial, { sunlit: true }),
    ...surface('exterior-base', base, pieces.foundation, { sunlit: true }),
    // Flashing sits in the sheltered corner between roof and wall.
    ...surface('exterior-flashing', flashing, pieces.trim, { roof: true, tint: roofTint(1 - shadows.contactOpacity) }),
    ...surface('exterior-corner-stones', cornerStones, pieces.trim, { sunlit: true }),
    ...details];
}

/**
 * How far the plinth stands proud of a wall. Only south faces project, so the plinth's top shows; elsewhere the game
 * camera would show the projection as a strip down the whole side.
 */
function plinthProjection(kit: ArchitectureKit, dy: number) {
  return dy > 0 ? kit.appearance.members.plinth.projection / kit.pixelsPerTile : 0;
}

/** A tile edge seen from outside: its centre, the along direction (left to right) and the outward direction. */
interface Face { center: Cell; along: Cell; out: Cell; turn: number; depth: number }

function faceFrame({ x, y, side, halfStep }: OpeningSpot, depth: number): Face {
  const { dx, dy, turn } = wallDirections.find((direction) => direction.side === side)!;
  const step = halfStep ? 0.5 : 0;
  return { center: { x: x + 0.5 + dx / 2 + Math.abs(dy) * step, y: y + 0.5 + dy / 2 + Math.abs(dx) * step },
    along: { x: dy, y: -dx }, out: { x: dx, y: dy }, turn, depth };
}

/** A point `along` from the face centre, `up` from the ground and `out` in front of the wall. */
const onFace = ({ center, along: a, out: o, depth }: Face, along: number, up: number, out: number): ShellPiece['position'] =>
  [center.x + a.x * along + o.x * out, up, center.y + a.y * along + o.y * out - depth];

type DressedOpening = OpeningSpot & { bottom: number; head: number; width: number; door: boolean;
  art: NonNullable<ReturnType<typeof openingArt>> };

/**
 * The art one pixel behind the wall face, shaded by the head and reveals, with a stone step and surround at a door
 * and a projecting sill under a window.
 */
function dressOpening(kit: ArchitectureKit, face: Face, { art, bottom, head, width, door }: DressedOpening): ShellPiece[] {
  const { pieces, members, shadows } = kit.appearance;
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
    edges: Edges) => {
    const ring = ringOf(kit, material);
    if (!ring) {
      result.push({ id: 'exterior_wall', material, turn, exteriorOnly: true, position: onFace(face, along, up, out),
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
  // The surround, its boxes stretched round the opening, each laid as trim; the border runs round the outline.
  const surround = surroundAround(kit, door, width, door ? 0 : bottom, head);
  for (const box of surround?.boxes ?? [])
    block(box.material, (box.min[0] + box.max[0]) / 2, box.min[1], (box.min[2] + box.max[2]) / 2,
      [0, 1, 2].map((k) => box.max[k] - box.min[k]) as [number, number, number], openEdges(box, surround!.boxes));
  const step = surround?.step;
  if (step) {
    const stepWidth = step.max[0] - step.min[0];
    const middle = (step.min[0] + step.max[0]) / 2;
    const tread = surround.threshold;
    // The nosing shades the riser, and the doorway shades the tread just in front of it.
    shadeBelow(middle, tread, stepWidth, tread, step.max[2] + 0.004);
    if (shadows.contactOpacity)
      result.push({ id: 'contact_shadow', turn, flat: true, exteriorOnly: true, contactShadow: [stepWidth, 2 * pixel],
        position: onFace(face, middle, tread + 0.004, 0) });
  }
  const frame = surround?.frame ?? [];
  const framed = frame.length > 0;
  if (framed && door) {
    // The wall beside the jambs is shaded up to the head.
    const jambs = frame.filter(({ min }) => min[1] < epsilon);
    const top = Math.max(...jambs.map(({ max }) => max[1]));
    shadeBeside(Math.min(...frame.map(({ min }) => min[0])), -1, 0, top, side);
    shadeBeside(Math.max(...frame.map(({ max }) => max[0])), 1, 0, top, side);
  }
  // Without a surround, a window gets a sill and a lintel.
  if (!door && !surround && stone && members.sill.thickness) {
    const sill = width + members.sill.overhang * pixel;
    const height = members.sill.thickness * pixel;
    const front = members.sill.projection * pixel;
    block(trim, 0, bottom - height, (front - pixel) / 2, [sill, height + 0.002, front + pixel], all);
    shadeBelow(0, bottom - height, sill + pixel, shadows.sillPixels * pixel);
  }
  // A window's head carries a lintel as wide as its sill.
  if (!door && !surround && pieces.lintel && members.lintel.thickness) {
    const lintel = width + members.lintel.overhang * pixel;
    const height = members.lintel.thickness * pixel;
    const front = members.lintel.projection * pixel;
    block(pieces.lintel, 0, head + rise, (front - pixel) / 2, [lintel, height + 0.002, front + pixel], all);
    shadeBelow(0, head + rise, lintel + pixel, shadows.sillPixels * pixel);
  }
  if ('painted' in art) {
    // A painted door stands on the threshold, as far behind the wall face as a sprite's art.
    result.push({ id: art.id, painted: true, turn, exteriorOnly: true, position: onFace(face, 0, bottom, -pixel) });
  } else {
    // The art's transparent bottom row drops below the threshold or sill.
    result.push({ id: art.id, sprite: true, turn, exteriorOnly: true, position: onFace(face, 0, bottom - pixel, -pixel) });
    // At the wall face, the arch's open top corners show the wall or the surround.
    result.push({ id: art.id, sprite: true, turn, exteriorOnly: true, position: onFace(face, 0, bottom - pixel + rise, 0.003),
      shoulders: framed ? frame[0].material : pieces.wall || kit.geometry.find(({ id }) => id === 'exterior_wall')!.material! });
  }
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

/**
 * The kit as one building sees it: finish assets and adornment rules that ask for a tag the building lacks drop out,
 * as if the kit left them empty.
 */
function kitForBuilding(building: Building, kit: ArchitectureKit): ArchitectureKit {
  const has = (tag: string | undefined) => !tag || !!building.tags?.includes(tag);
  const { pieces, pieceTags, adornments } = kit.appearance;
  const tagOf = (field: string) => pieceTags[field as keyof typeof pieceTags];
  const kept = Object.fromEntries(Object.entries(pieces).map(([field, id]) => [field, has(tagOf(field)) ? id : ''])) as typeof pieces;
  return { ...kit, appearance: { ...kit.appearance,
    pieces: { ...kept, window: kept.glazedWindow || kept.window, door: kept.ornateDoor || kept.door },
    adornments: { ...adornments, rules: adornments.rules.filter(({ onlyTagged }) => has(onlyTagged)) },
  } };
}

const oppositeSide: Record<CompassSide, CompassSide> = { south: 'north', north: 'south', west: 'east', east: 'west' };

/** The role a wall face plays for the kit's adornment rules, relative to the entrance's wall. */
export function wallRole(side: CompassSide, entrance: CompassSide, courtyard: boolean) {
  if (courtyard) return 'courtyard';
  return side === entrance ? 'front' : side === oppositeSide[entrance] ? 'back' : 'side';
}

/** Kit adornment rules laid out along every wall run, clear of the openings and their dressing. */
function adornWalls(building: Building, kit: ArchitectureKit, tiles: Map<string, Tile>, openings: DressedOpening[],
  depth: number): ShellPiece[] {
  const { members, pieces, shadows } = kit.appearance;
  const { adornments } = kit.appearance;
  if (!adornments.rules.length && !adornments.weathering.patchShades && !adornments.weathering.dampShades) return [];
  const massing = building.massing!;
  const pixel = 1 / kit.pixelsPerTile;
  const stone = kit.materials.some(({ id }) => id === pieces.foundation);
  const frame = pieces.frame;
  const corner = (pieces.cornerPost || frame) ? members.cornerPost.thickness : 1;
  const beamEndArt = kit.sprites.find(({ id }) => id === pieces.beamEnd);
  const beamEndPixels = beamEndArt ? beamEndArt.pixels[1] - 1 : 0;
  const wallMaterial = pieces.wall || kit.geometry.find(({ id }) => id === 'exterior_wall')!.material!;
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
      (dx ? opening.x : opening.y) + 0.5 + (dx + dy) / 2 === run.line &&
      openingCentre(opening) > run.from && openingCentre(opening) < run.to);
    const holes = onRun.map((opening) => {
      const { width, bottom, head, door } = opening;
      const center = openingCentre(opening);
      const frame = surroundAround(kit, door, width, door ? 0 : bottom, head)?.frame ?? [];
      // A surround keeps details clear of its boxes; a window without one, of its sill and lintel.
      if (frame.length || door) {
        const margin = frame.length ? Math.max(...frame.map(({ max }) => max[0])) - width / 2 : 0;
        return {
          left: (center - width / 2 - margin) / pixel, right: (center + width / 2 + margin) / pixel,
          bottom: (door ? bottom : Math.min(bottom, ...frame.map(({ min }) => min[1]))) / pixel,
          top: Math.max(head, ...frame.map(({ max }) => max[1])) / pixel,
        };
      }
      const margin = stone ? members.sill.overhang / 2 * pixel : 0;
      return {
        left: (center - width / 2 - margin) / pixel, right: (center + width / 2 + margin) / pixel,
        bottom: bottom / pixel - (stone ? members.sill.thickness : 0),
        top: head / pixel + (kit.appearance.pieces.lintel ? members.lintel.thickness + (dy > 0 ? 1 : 0) : 0),
      };
    });
    // Keep details off the floor beams, where the kit draws them.
    const beamHeight = members.wallBeam.thickness * pixel;
    if (frame && (beamHeight || beamEndPixels)) {
      const [, slab] = storeyHeights(kit);
      for (const girt of run.girts)
        holes.push({ left: run.from / pixel, right: run.to / pixel,
          bottom: Math.min(girt - beamHeight, girt + slab / 2 - beamEndPixels / 2 * pixel) / pixel,
          top: Math.max(girt + slab, girt + slab / 2 + beamEndPixels / 2 * pixel) / pixel });
    }
    const entrance = onRun.find((opening) => 'entrance' in opening);
    const top = run.eave - (frame ? beamHeight : 0);
    const { decorations, tint } = layoutWallAdornments({
      key: `${building.id}/${run.side}/${run.line}/${run.from}`,
      side: wallRole(run.side, massing.entrance.side, run.courtyard), adornments, sprites: kit.sprites, openings: holes, reverse,
      sills: onRun.flatMap((opening, i) => opening.door ? [] : [holes[i]]),
      entrance: entrance && openingCentre(entrance) / pixel,
      bounds: {
        left: run.from / pixel + corner, right: run.to / pixel - corner,
        bottom: stone ? members.plinth.thickness : 0, top: top / pixel - 1,
      },
    });
    // The wall's texture runs along x on front and back walls, and along z (y less the depth) on side walls.
    if (tint) result.push({ id: 'wall_weathering', material: wallMaterial, turn, exteriorOnly: true,
      wallTint: { ...tint, texelOffset: dx ? -depth / pixel : 0 },
      position: position(tint.left + tint.width / 2, tint.bottom + tint.height / 2, 0.001) });
    const ledge = stone ? plinthProjection(kit, dy) : 0;
    for (const { art, box } of decorations) {
      const [ax, ay] = art.anchorPixels;
      const along = (alongSign > 0 ? box.left : box.right) + alongSign * ax;
      // Details at the foot of the wall stand on the front edge of a projecting plinth, not behind its top.
      const out = (box.bottom === Math.ceil(members.plinth.thickness) ? ledge : 0) + 0.002;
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

/**
 * The massing's free-standing walls: a run of wall between gates and corners, with pillars at the ends, corners, beside
 * the gates and every few tiles, all capped with the kit's coping.
 */
function compoundWallPieces(massing: ExteriorShape, kit: ArchitectureKit, depth: number): ShellPiece[] {
  const pixel = 1 / kit.pixelsPerTile;
  const result: ShellPiece[] = [];
  // A box round a stretch of tile centres, standing out `out` beyond them on every side.
  const stretch = (from: Cell, to: Cell, out: number, up: number, height: number, stone: string) =>
    result.push(box(kit, stone, [Math.min(from.x, to.x) + 0.5 - out, Math.max(from.x, to.x) + 0.5 + out],
      [Math.min(from.y, to.y) + 0.5 - out, Math.max(from.y, to.y) + 0.5 + out], up, height, depth));
  for (const wall of massing.walls ?? []) {
    const look = compoundWallStyle(kit.appearance, wall.fence);
    if (!look) throw new Error(`Wall ${wall.id} uses missing fence style ${wall.fence}.`);
    const material = look.material || kit.appearance.pieces.wall || kit.geometry.find(({ id }) => id === 'exterior_wall')!.material!;
    const half = look.thickness * pixel / 2;
    const pillar = half + 2 * pixel;
    const height = wall.height ?? look.height;
    const railCount = look.railCount ?? 0;
    const finish = (from: Cell, to: Cell, out: number, top: number, rails = 0) => {
      if (rails) {
        for (const { top: railTop, thickness } of fenceRailBands(top, rails, kit.pixelsPerTile))
          stretch(from, to, out, railTop - thickness, thickness, material);
      } else {
        stretch(from, to, out, 0, top, material);
      }
      if (look.coping) stretch(from, to, out + pixel, top, 2 * pixel, look.coping);
    };
    const gates = new Set((wall.gates ?? []).map(({ x, y }) => key(x, y)));
    const pillars = new Map(wall.points.map((point) => [key(point.x, point.y), point]));
    for (const segment of compoundWallSegments(wall)) {
      const cells = segmentCells(segment);
      let run: Cell[] = [];
      const close = () => {
        if (run.length) finish(run[0], run[run.length - 1], half, height, railCount);
        run = [];
      };
      cells.forEach((cell, i) => {
        if (gates.has(key(cell.x, cell.y))) {
          close();
          for (const side of [cells[i - 1], cells[i + 1]])
            if (side && !gates.has(key(side.x, side.y))) pillars.set(key(side.x, side.y), side);
          return;
        }
        run.push(cell);
        if (look.pillarEvery && i % look.pillarEvery === 0) pillars.set(key(cell.x, cell.y), cell);
      });
      close();
    }
    for (const cell of pillars.values())
      if (!gates.has(key(cell.x, cell.y))) finish(cell, cell, pillar, height + 3 * pixel);
  }
  return result;
}

/** The parapet rim's thickness: half the stock wall, in whole art pixels. */
function parapetRim(kit: ArchitectureKit) {
  const thickness = kit.geometry.find(({ id }) => id === 'exterior_wall')!.sizeTiles[2];
  return Math.round(thickness / 2 * kit.pixelsPerTile) / kit.pixelsPerTile;
}

type PieceOfKit = ArchitectureKit['geometry'][number];
type SpanExtent = { from: number; to: number; lo: number; hi: number };

/** A boxed piece's stretch span across and the extent of its boxes along it, in tiles. */
function spanExtent(piece: PieceOfKit, pixel: number): SpanExtent {
  const [from, to] = piece.stretch!.x!.map((value) => value * pixel);
  return { from, to, lo: Math.min(...piece.boxes!.map(({ min }) => min[0])), hi: Math.max(...piece.boxes!.map(({ max }) => max[0])) };
}

/**
 * Parapets along every edge of a flat roof that drops away, with a coping, merlons and a frieze on the front.
 * Runs gather edges on one line at one height. At an inside corner a run reaches across the rim of the run it meets.
 */
function flatRoofEdges(massing: ExteriorShape, kit: ArchitectureKit, tiles: Map<string, Tile>, depth: number, seed = 0): ShellPiece[] {
  const { roof: look, pieces, members, shadows } = kit.appearance;
  if (!look.parapetHeight) return [];
  const pixel = 1 / kit.pixelsPerTile;
  const rim = parapetRim(kit);
  const railing = kit.geometry.find(({ id }) => id === pieces.railing);
  const merlon = kit.geometry.find(({ id }) => id === pieces.merlon);
  const wallMaterial = pieces.wall || kit.geometry.find(({ id }) => id === 'exterior_wall')!.material!;
  const trim = pieces.trim || pieces.foundation;
  const copingRing = ringOf(kit, trim);
  const coping = kit.materials.some(({ id }) => id === trim) ? members.coping.thickness * pixel : 0;
  const frieze = kit.materials.some(({ id }) => id === pieces.frieze) ? Math.min(members.frieze.thickness * pixel, look.parapetHeight) : 0;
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
      span: [number, number] = [run.at, run.to], ring?: Ring, merlon = false): ShellPiece => {
      const across: [number, number] = (dx || dy) > 0 ? [run.line - inward, run.line + outward] : [run.line - outward, run.line + inward];
      const along: [number, number] = [span[0] - before, span[1] + after];
      if (ring) {
        const surface: Surface = { vertices: [], tiles: [], texels: true };
        const middle = (along[0] + along[1]) / 2;
        const line = (across[0] + across[1]) / 2;
        const position: Vector = dx ? [line, up, middle - depth] : [middle, up, line - depth];
        appendTrimBox(surface, ring, kit.pixelsPerTile, position, dx ? [0, 0, 1] : [1, 0, 0],
          [0, 1, 0], [dx, 0, dy], [along[1] - along[0], tall, inward + outward], along[0],
          { bottom: true, top: !merlon, left: !merlon && !before, right: !merlon && !after });
        return { id: 'exterior-parapet-coping', material, position: [0, 0, 0], surface, roof: true,
          exteriorOnly: true, sunlit: true };
      }
      return box(kit, material, dx ? across : along, dx ? along : across, up, tall, depth, { roof: true });
    };
    // Lays a stretched piece along the run, centred over the rim, standing at `base`; `where` is the part of the run
    // its span covers, given the span and the piece's own extent along it.
    const lay = (piece: PieceOfKit, base: number, where: (extent: SpanExtent) => [number, number]) => {
      const sign = (dx || dy) > 0 ? 1 : -1;
      const centre = run.line - sign * rim / 2;
      const extent = spanExtent(piece, pixel);
      const parts = stretchBoxes(piece.boxes!, { x: { span: [extent.from, extent.to], repeat: piece.stretch!.repeat,
        to: where(extent) } });
      for (const part of parts) {
        const across: [number, number] = sign > 0 ? [centre + part.min[2], centre + part.max[2]] : [centre - part.max[2], centre - part.min[2]];
        const along: [number, number] = [part.min[0], part.max[0]];
        const up = base + part.min[1];
        const tall = part.max[1] - part.min[1];
        const ring = ringOf(kit, part.material);
        if (!ring) {
          result.push(box(kit, part.material, dx ? across : along, dx ? along : across, up, tall, depth, { roof: true }));
          continue;
        }
        // A bordered material outlines each part, except where it stands against another part.
        const surface: Surface = { vertices: [], tiles: [], texels: true };
        const middle = (along[0] + along[1]) / 2;
        const line = (across[0] + across[1]) / 2;
        appendTrimBox(surface, ring, kit.pixelsPerTile, dx ? [line, up, middle - depth] : [middle, up, line - depth],
          dx ? [0, 0, 1] : [1, 0, 0], [0, 1, 0], [dx, 0, dy], [along[1] - along[0], tall, across[1] - across[0]], along[0],
          openEdges(part, parts));
        result.push({ id: 'exterior-piece', material: part.material, position: [0, 0, 0], surface, roof: true,
          exteriorOnly: true, sunlit: true });
      }
    };
    if (run.courtyard && railing) {
      // A court's edge gets the kit's railing in place of the solid parapet, its end posts inside the run.
      lay(railing, height, ({ from, to, lo, hi }) => [run.at + from - lo, run.to - (hi - to)]);
      continue;
    }
    if (look.parapetDecay > 0) {
      // Seeded ruin decay: merge adjacent intact tiles into continuous coping runs (no domino seams),
      // and break decayed tiles into varied destroyed silhouettes (full breaches with fallen slabs,
      // stepped half-tile crumbles, notched edges, and low stone stubs).
      const front = run.side === 'south' && !run.courtyard;
      const overhang = front ? members.coping.projection * pixel : 0;
      const sideHash = run.side.charCodeAt(0) * 31 + run.side.charCodeAt(1) * 7;
      if (front && frieze) {
        result.push(strip(pieces.frieze, rim, members.frieze.projection * pixel, height - frieze, frieze, [0, 0],
          [run.at, run.to], ringOf(kit, pieces.frieze)));
      }
      const rubbleMat = kit.materials.some(({ id }) => id === pieces.foundation) ? pieces.foundation : wallMaterial;
      const tileRand = (tile: number, salt = 0) => {
        let h = Math.imul((seed ^ salt) ^ 0x9e3779b9, 2654435761);
        h = Math.imul(h ^ (tile * 73856093) ^ (Math.round(run.line * 16) * 19349663) ^ sideHash, 2246822519);
        return ((h >>> 0) % 1000) / 1000;
      };
      const isDecayed = (tile: number) => tileRand(tile) < look.parapetDecay;
      const snap = (frac: number) => Math.max(pixel, Math.round((look.parapetHeight * frac) / pixel) * pixel);
      const sign = (dx || dy) > 0 ? 1 : -1;
      const deckBox = (mat: string, alongStart: number, alongEnd: number, inStart: number, inEnd: number, up: number, tall: number) => {
        const across: [number, number] = sign > 0 ? [run.line - inEnd, run.line - inStart] : [run.line + inStart, run.line + inEnd];
        const along: [number, number] = [alongStart, alongEnd];
        return box(kit, mat, dx ? across : along, dx ? along : across, up, tall, depth, { roof: true });
      };

      let tile = run.at;
      while (tile < run.to) {
        if (!isDecayed(tile)) {
          // Group contiguous intact tiles into one unbroken parapet + coping span.
          const start = tile;
          while (tile < run.to && !isDecayed(tile)) tile++;
          const segEnds: [number, number] = [start === run.at ? ends[0] : 0, tile === run.to ? ends[1] : 0];
          const segSpan: [number, number] = [start, tile];
          result.push(strip(wallMaterial, rim, 0, height, look.parapetHeight, segEnds, segSpan));
          const top = height + look.parapetHeight;
          if (coping) result.push(strip(trim, rim, overhang, top, coping, segEnds, segSpan, copingRing));
          continue;
        }
        const r = tileRand(tile);
        const r2 = tileRand(tile, 0x517cc1b7);
        const r3 = tileRand(tile, 0x94d049bb);
        const segEnds: [number, number] = [tile === run.at ? ends[0] : 0, tile === run.to - 1 ? ends[1] : 0];
        const variant = Math.floor(r3 * 3);
        if (r < look.parapetDecay * 0.48) {
          // Full breach: rim ripped away down to a jagged exposed stone scar, with a broken coping chunk
          // still hanging over the edge and 2 rubble fragments spilled inward onto the deck.
          const scarH = pixel * 2;
          const a = tile + Math.floor(r2 * 3) * pixel;
          const b = tile + (12 + Math.floor(((r2 * 5) % 1) * 3)) * pixel;
          // Left jagged stone tooth at the fracture edge.
          if (a > tile) result.push(strip(rubbleMat, rim, 0, height, snap(0.28), [segEnds[0], 0], [tile, a]));
          // Exposed broken scar dipping across the breach floor right along the outer edge.
          result.push(strip(rubbleMat, rim + pixel * 2, 0, height, scarH * 0.5, [0, 0], [a, b]));
          // Fallen broken coping slab resting partly across the missing rim line, angled by offset.
          const s0 = tile + (2 + Math.floor(((r2 * 13) % 1) * 4)) * pixel;
          const s1 = s0 + (7 + Math.floor(((r2 * 7) % 1) * 4)) * pixel;
          result.push(deckBox(rubbleMat, s0, s1, rim + pixel, rim + 6 * pixel, height, pixel * 3));
          // Smaller chip trailing onto the terrace deck.
          const c0 = tile + (1 + Math.floor(((r2 * 19) % 1) * 9)) * pixel;
          const c1 = c0 + (3 + Math.floor(((r2 * 23) % 1) * 3)) * pixel;
          result.push(deckBox(trim, c0, c1, rim + 7 * pixel, rim + 11 * pixel, height, pixel * 2));
          // Right tooth.
          if (b < tile + 1) result.push(strip(rubbleMat, rim, 0, height, snap(0.32), [0, segEnds[1]], [b, tile + 1]));
        } else if (variant === 0) {
          // Stepped collapse descending left-to-right with raw stone fracture caps.
          const split = tile + (6 + Math.floor(r2 * 4)) * pixel;
          result.push(strip(wallMaterial, rim, 0, height, snap(0.62), [segEnds[0], 0], [tile, split]));
          result.push(strip(rubbleMat, rim, 0, height + snap(0.62), pixel, [0, 0], [tile, split]));
          result.push(strip(rubbleMat, rim, 0, height, snap(0.24), [0, segEnds[1]], [split, tile + 1]));
          result.push(deckBox(rubbleMat, split + pixel, split + 6 * pixel, rim + pixel, rim + 5 * pixel, height, pixel * 2));
        } else if (variant === 1) {
          // Stepped collapse ascending left-to-right with spilled stone chip.
          const split = tile + (6 + Math.floor(r2 * 4)) * pixel;
          result.push(strip(rubbleMat, rim, 0, height, snap(0.22), [segEnds[0], 0], [tile, split]));
          result.push(strip(wallMaterial, rim, 0, height, snap(0.58), [0, segEnds[1]], [split, tile + 1]));
          result.push(strip(rubbleMat, rim, 0, height + snap(0.58), pixel, [0, 0], [split, tile + 1]));
          result.push(deckBox(trim, tile + 2 * pixel, tile + 6 * pixel, rim + 2 * pixel, rim + 6 * pixel, height, pixel * 2));
        } else {
          // Jagged deep V-notch: two uneven broken teeth with exposed raw stone center and a fallen chunk.
          const a = tile + 4 * pixel;
          const b = tile + 12 * pixel;
          result.push(strip(wallMaterial, rim, 0, height, snap(0.72), [segEnds[0], 0], [tile, a]));
          result.push(strip(rubbleMat, rim, 0, height + snap(0.72), pixel, [0, 0], [tile, a]));
          result.push(strip(rubbleMat, rim, 0, height, pixel * 2, [0, 0], [a, b]));
          result.push(deckBox(rubbleMat, a + pixel, b - pixel, rim + 2 * pixel, rim + 7 * pixel, height, pixel * 2));
          result.push(strip(wallMaterial, rim, 0, height, snap(0.52), [0, segEnds[1]], [b, tile + 1]));
          result.push(strip(rubbleMat, rim, 0, height + snap(0.52), pixel, [0, 0], [b, tile + 1]));
        }
        tile++;
      }
      continue;
    }
    result.push(strip(wallMaterial, rim, 0, height, look.parapetHeight, ends));
    const top = height + look.parapetHeight;
    // Only the outer front wall gets the coping overhang, the frieze and the coping's shadow.
    const front = run.side === 'south' && !run.courtyard;
    const overhang = front ? members.coping.projection * pixel : 0;
    if (coping) result.push(strip(trim, rim, overhang, top, coping, ends, [run.at, run.to], copingRing));
    if (front && frieze) result.push(strip(pieces.frieze, rim, members.frieze.projection * pixel, top - frieze, frieze, [0, 0],
      [run.at, run.to], ringOf(kit, pieces.frieze)));
    if (front && coping && shadows.beamPixels && shadows.contactOpacity)
      result.push({ id: 'contact_shadow', roof: true, exteriorOnly: true,
        contactShadow: [run.to - run.at, shadows.beamPixels * pixel],
        position: [(run.at + run.to) / 2, top - shadows.beamPixels * pixel / 2, run.line + overhang + 0.004 - depth] });
    if (!look.merlonSides && !front) continue;
    if (merlon && !inside(-1) && !inside(1)) {
      // The kit's merlon piece repeats along the run from its start; the last gap falls beyond the end.
      lay(merlon, top + coping, ({ from, to, hi }) => [run.at + from, run.to + (to - hi)]);
    } else if (members.merlon.width && members.merlon.thickness && !inside(-1) && !inside(1)) {
      // Merlons stand on the coping, evenly spaced and centred on the run, each with its own cap.
      const size = members.merlon.width * pixel;
      const gap = members.merlon.gap * pixel;
      const length = run.to - run.at;
      const count = Math.max(1, Math.floor((length + gap) / (size + gap)));
      const start = run.at + (length - count * size - (count - 1) * gap) / 2;
      const up = top + coping;
      const tall = members.merlon.thickness * pixel;
      for (let i = 0; i < count; i++) {
        const span: [number, number] = [start + i * (size + gap), start + i * (size + gap) + size];
        result.push(strip(wallMaterial, rim, 0, up, tall, [0, 0], span));
        if (coping) result.push(strip(trim, rim, 0, up + tall, coping, [0, 0], span, copingRing, true));
      }
    }
  }
  return result;
}

/** Roof adornment rules stand props on each flat block's deck, clear of the parapets, holes and taller blocks. */
function roofProps(building: Building, kit: ArchitectureKit, depth: number): ShellPiece[] {
  const { shadows } = kit.appearance;
  const { adornments } = kit.appearance;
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
      adornments: { ...adornments, weathering: { ...adornments.weathering, patchShades: 0, dampShades: 0 } },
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
/** Collect only the joins of faces on the same hip. The roof patches already account for higher intersecting blocks. */
function collectHipEdges(edges: Map<Plane, Map<Plane, [Cell, Cell][]>>, plane: Plane, group: Plane[], patch: Cell[]) {
  for (const other of group.slice(group.indexOf(plane) + 1)) {
    for (let i = 0; i < patch.length; i++) {
      const a = patch[i], b = patch[(i + 1) % patch.length];
      if (Math.hypot(b.x - a.x, b.y - a.y) < epsilon ||
        [a, b].some((point) => Math.abs(value(plane, point) - value(other, point)) > epsilon)) continue;
      if (!edges.has(plane)) edges.set(plane, new Map());
      const joins = edges.get(plane)!;
      if (!joins.has(other)) joins.set(other, []);
      joins.get(other)!.push([a, b]);
    }
  }
}

function pitchedRoofDetails(blocks: BuildingBlock[], roofMaterial: string, kit: ArchitectureKit, tiles: Map<string, Tile>, depth: number,
  hipEdges: Map<Plane, Map<Plane, [Cell, Cell][]>>): ShellPiece[] {
  const { roof: look, pieces, facade, members } = kit.appearance;
  const { rake: verge } = members;
  const pixel = 1 / kit.pixelsPerTile;
  const result: ShellPiece[] = [];
  const cap = kit.geometry.find(({ id }) => id === pieces.ridge);
  // The cap piece's scale that makes it as wide as the ridge member.
  const ridgeScale = (alongY: boolean) => cap ? (alongY ? members.frontRidge : members.sideRidge).width * pixel / cap.sizeTiles[0] : 0;
  const rake = kit.geometry.find(({ id }) => id === pieces.rake);
  const vent = kit.sprites.find(({ id, placement }) => id === pieces.vent && placement === 'wall');
  const acroterion = kit.sprites.find(({ id, placement }) => id === pieces.acroterion && placement === 'wall');
  const rakeRing = rake && ringOf(kit, rake.material!);
  const boards: Surface = { vertices: [], tiles: [], texels: true };
  // The kit's ridge material wins; otherwise the roof material names its own cap, or the cap is the roof itself.
  const roofAsset = kit.materials.find(({ id }) => id === roofMaterial);
  const capMaterial = pieces.ridgeMaterial || roofAsset?.ridgeCap || roofMaterial;
  const capRing = ringOf(kit, capMaterial);
  // A bordered cap is swept in the kit's ridge cap profile, or in its saddle where the roof material asks for one.
  const ridgeCap = profileOf(kit, pieces.ridgeProfile);
  const saddle = roofAsset?.ridge === 'saddle' ? profileOf(kit, pieces.saddleProfile) : undefined;
  const roll = roofAsset?.edges === 'rolled' ? profileOf(kit, pieces.rollProfile) : undefined;
  const caps: Surface = { vertices: [], tiles: [], texels: true };
  if (cap && capRing && ridgeCap) for (const [plane, joins] of hipEdges) for (const [other, segments] of joins) {
    // Merge tile fragments so the cap reads as a single piece, with breaks only where the roof is interrupted.
    const axis = plane.y === other.y ? 'y' : 'x';
    const runs: [Cell, Cell][] = [];
    for (const [a, b] of segments.map(([a, b]) => a[axis] <= b[axis] ? [a, b] : [b, a])
      .sort(([a], [b]) => a[axis] - b[axis])) {
      const last = runs.at(-1);
      if (!last || a[axis] > last[1][axis] + epsilon) runs.push([a, b]);
      else if (b[axis] > last[1][axis]) last[1] = b;
    }
    for (const [a, b] of runs) {
      const dx = b.x - a.x, dz = b.y - a.y, rise = value(plane, b) - value(plane, a);
      const run = Math.hypot(dx, dz);
      const length = Math.hypot(run, rise);
      const size = ridgeScale(axis === 'y');
      if (!size) continue;
      // Diagonal hips use a narrower cap than the ridge to keep four seams from dominating the tiles.
      const ridgeWidth = cap.sizeTiles[0] * size + 2.5 * pixel;
      const width = Math.abs(rise) > epsilon ? Math.min(5 * pixel, ridgeWidth) : ridgeWidth;
      const radius = Math.min(width / 2, length / 4);
      if (radius <= epsilon) continue;
      const center = mix(a, b, 0.5);
      if (saddle && Math.abs(rise) <= epsilon) {
        // The saddle is scaled as the ridge cap is, so the two keep the sizes they are drawn at.
        const scale = cap.sizeTiles[0] * size / widthOf(ridgeCap);
        appendRidgeProfile(caps, capRing, kit.pixelsPerTile, [center.x, value(plane, center), center.y - depth],
          [dx / length, 0, dz / length], [0, 1, 0], [-dz / run, 0, dx / run], length + widthOf(saddle) * scale / 2,
          sweptProfile(saddle, scale));
        continue;
      }
      appendRidgeProfile(caps, capRing, kit.pixelsPerTile, [center.x, value(plane, center), center.y - depth],
        [dx / length, rise / length, dz / length], [-dx / run * rise / length, run / length, -dz / run * rise / length],
        [-dz / run, 0, dx / run], length, sweptProfile(ridgeCap, 2 * radius / widthOf(ridgeCap)), true);
    }
  }
  for (const block of blocks) {
    const { roof } = block;
    if (roof.kind !== 'gable') continue;
    const eave = blockHeight(block, kit);
    const alongY = roof.ridge === 'y';
    const span = alongY ? block.width : block.depth;
    const length = alongY ? block.depth : block.width;
    const size = ridgeScale(alongY);
    // Where the ridge's top ends at the front gable, for the apex ornament to stand on.
    let ridgeTop = eave + roof.rise;
    let ridgeFront = block.y + block.depth + look.overhang + verge.projection * pixel;
    if (cap && size) {
      // Seat a narrow row of ridge tiles into the roof so it separates the slopes.
      const [capWidth, capHeight, capLength] = cap.sizeTiles;
      const position: Vector = [block.x + (alongY ? span : length) / 2, eave + roof.rise - capHeight * size / 2,
        block.y + (alongY ? length : span) / 2 - depth];
      if (capRing && ridgeCap) {
        // A bordered cap is the kit's ridge cap profile, as wide as the ridge, lying on it. It runs out over the
        // roof's overhang, and at a raked gable past the front of the rake boards; either way it sticks out a few
        // pixels, as a beam end does.
        const radius = capWidth * size / 2;
        const beyond = 3 * pixel;
        const reach = look.overhang + (verge.projection + verge.depth / 2) * pixel + beyond;
        const front = alongY ? reach : look.overhang + beyond;
        // With no back board to cover, end the cap at the last course of tiles.
        const back = !alongY ? front : look.rearRake ? reach : look.overhang;
        // Seated on the ridge, so both outlined edges stay above the slopes.
        position[1] = eave + roof.rise;
        if (alongY) position[2] += (front - back) / 2;
        const axes: [Vector, Vector, Vector] = [alongY ? [0, 0, 1] : [1, 0, 0], [0, 1, 0], alongY ? [1, 0, 0] : [0, 0, 1]];
        // The cap's tapered end starts its height short of its tip.
        const profile = sweptProfile(saddle ?? ridgeCap, 2 * radius / widthOf(ridgeCap));
        const capHeight = Math.max(...profile.map(({ up }) => up));
        appendRidgeProfile(caps, capRing, kit.pixelsPerTile, position, ...axes, length + front + back, profile);
        ridgeTop += capHeight;
        ridgeFront = block.y + block.depth + front - capHeight;
      } else {
        ridgeTop += capHeight * size / 2;
        result.push({ id: cap.id, material: capMaterial, roof: true, ridge: true, exteriorOnly: true, position,
          scale: [size, size, length / capLength], turn: alongY ? undefined : 1 });
      }
    }
    if (!alongY) continue;
    // The ornament stands on the ridge end unless the roof in front rises to the ridge. Its art keeps a transparent
    // bottom row, so it sinks one pixel to stand on the ridge.
    const apexPoint = { x: block.x + span / 2, y: block.y + block.depth };
    const before = tiles.get(key(Math.floor(apexPoint.x), apexPoint.y));
    // Over thatch rolled across the verges, the ornament (crossed poles) crosses where the two rolls meet instead.
    const rolledApex: Vector = [block.x + span / 2, Math.round((eave + roof.rise) / pixel) * pixel,
      block.y + block.depth + look.overhang + (verge.projection + verge.thickness / 2 + 1) * pixel - depth];
    if (acroterion && (!before || value(exposed(before.planes, apexPoint), apexPoint) < eave + roof.rise - epsilon))
      result.push({ id: acroterion.id, sprite: true, exteriorOnly: true, position: rakeRing && roll ? rolledApex
        : [block.x + span / 2, Math.round(ridgeTop / pixel) * pixel - pixel, ridgeFront - depth] });
    const ends =[{ line: block.y + block.depth, out: 1 }, ...(look.rearRake ? [{ line: block.y, out: -1 }] : [])];
    for (const { line, out } of ends) {
      if (rake && verge.thickness && verge.depth) {
        const [beamLength, beamHeight, beamDepth] = rake.sizeTiles;
        // Each board runs from the eave overhang to the ridge along the verge, lapping onto the roof edge.
        const pitch = Math.atan2(roof.rise, span / 2);
        const run = span / 2 + look.overhang;
        const low = eave - Math.tan(pitch) * look.overhang;
        const board = verge.thickness * pixel;
        const boardDepth = verge.depth * pixel;
        for (const side of [-1, 1]) {
          const position: Vector = [block.x + span / 2 + side * run / 2, (low + eave + roof.rise) / 2 - board * 0.6,
            line + out * (look.overhang + verge.projection * pixel) - depth];
          const boardLength = Math.hypot(run, eave + roof.rise - low);
          if (rakeRing && roll) {
            // Thatch rolls over the verge from the eave to the ridge.
            const z = line + out * (look.overhang + verge.projection * pixel) - depth;
            appendRoll(boards, rakeRing, kit.pixelsPerTile, [block.x + span / 2 + side * run, low, z],
              [block.x + span / 2, eave + roof.rise, z], [0, 0, out], roll, board, 0);
            continue;
          }
          if (rakeRing) {
            // The board's lower end is its own end; at the ridge it meets the other board.
            const roll = -side * pitch;
            appendTrimBox(boards, rakeRing, kit.pixelsPerTile, position, [Math.cos(roll), Math.sin(roll), 0],
              [-Math.sin(roll), Math.cos(roll), 0], [0, 0, out], [boardLength, board, boardDepth], 0,
              { bottom: true, top: true, left: side < 0, right: side > 0 }, true);
            continue;
          }
          result.push({ id: rake.id, roof: true, exteriorOnly: true, roll: -side * pitch, position,
            scale: [boardLength / beamLength, board / beamHeight, boardDepth / beamDepth] });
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
 * Timber along exposed east and west eaves and the sloping verges of east–west gables; on a `rolled` roof, thatch, a
 * round roll of the rake material.
 */
function sideEaveBoards(kit: ArchitectureKit, tiles: Map<string, Tile>, depth: number, roll?: Profile): ShellPiece[] {
  const { roof: look, pieces, members } = kit.appearance;
  const rake = kit.geometry.find(({ id }) => id === pieces.rake);
  if (!rake || !members.rake.thickness || !look.overhang) return [];
  const pixel = 1 / kit.pixelsPerTile;
  // One art pixel proud of the tiles, so the board's ends barely stand above the roof's back edge.
  const thickness = pixel;
  const { repeatTiles: [repeatX], inkedBorder } = kit.materials.find(({ id }) => id === rake.material)!;
  const ring = ringOf(kit, rake.material!);
  const surface: Surface = { vertices: [], tiles: [], ...(ring && { texels: true as const }) };
  // One texel column runs along the board, so its grain follows its length.
  const along = ([, , z]: Vertex): [number, number] => [0.4 * repeatX, z];
  // With a border, the board is mapped in plan, across and northwards, so the ring runs down its long edges.
  const place = ([vx, , vz]: Vertex): [number, number] => [vx * kit.pixelsPerTile, -vz * kit.pixelsPerTile];
  const edgePlane = (tile: Tile | undefined, dx: number, y: number) => {
    if (!tile || !dropsAway(tiles, tile, dx, 0)) return;
    const edge = { x: tile.x + 0.5 + dx / 2, y };
    const plane = exposed(tile.planes, edge);
    return plane.eastWestGable || plane.shed || (!plane.y && plane.x * dx < 0) ? plane : undefined;
  };
  for (const tile of tiles.values()) {
    const { x, y } = tile;
    for (const dx of [-1, 1]) {
      if (!dropsAway(tiles, tile, dx, 0)) continue;
      const corner = (dy: number) => dropsAway(tiles, tile, 0, dy) && dropsAway(tiles, tile, dx, dy);
      const first = y - (corner(-1) ? look.overhang : 0);
      const last = y + 1 + (corner(1) ? look.overhang : 0);
      // Divide the board where the roof changes slope, including mid-tile ridges.
      const edgeX = x + (dx > 0 ? 1 : 0);
      const cuts = new Set([first, last]);
      for (const crossing of planeCrossings(tile.planes.flat())) {
        const a = crossing({ x: edgeX, y: first }), b = crossing({ x: edgeX, y: last });
        if (a * b < -epsilon * epsilon) cuts.add(first + (last - first) * a / (a - b));
      }
      const breaks = [...cuts].sort((a, b) => a - b);
      for (let i = 1; i < breaks.length; i++) {
        const north = breaks[i - 1], south = breaks[i];
        const plane = edgePlane(tile, dx, (north + south) / 2);
        if (!plane) continue;
        const width = (members.rake.thickness + (plane.shed ? 2 : 0)) * pixel;
        const outer = x + (dx > 0 ? 1 : 0) + dx * look.overhang;
        const inner = outer - dx * width;
        const at = (px: number, z: number, lift: number): Vertex => [px, value(plane, { x: px, y: z }) + lift, z - depth];
        if (ring && roll) {
          appendRoll(surface, ring, kit.pixelsPerTile, at(outer, north, 0), at(outer, south, 0), [dx, 0, 0],
            roll, width, north);
          continue;
        }
        // Ends close the board where the next tile along carries none.
        const ends = ([[north, -1], [south, 1]] as const).filter(([line, dy]) => {
          const adjacent = line === first || line === last ? tiles.get(key(x, y + dy)) : tile;
          return !edgePlane(adjacent, dx, line + dy * epsilon);
        });
        const faces: Vertex[][] = [
          [at(outer, north, thickness), at(outer, south, thickness), at(inner, south, thickness), at(inner, north, thickness)],
          [at(outer, north, 0), at(outer, south, 0), at(outer, south, thickness), at(outer, north, thickness)],
          [at(inner, north, 0), at(inner, south, 0), at(inner, south, thickness), at(inner, north, thickness)],
        ];
        for (const [line] of ends)
          faces.push([at(outer, line, 0), at(inner, line, 0), at(inner, line, thickness), at(outer, line, thickness)]);
        const extent: Extent = { s: [Math.min(inner, outer) * kit.pixelsPerTile, Math.max(inner, outer) * kit.pixelsPerTile],
          t: [-(south - depth) * kit.pixelsPerTile, -(north - depth) * kit.pixelsPerTile] };
        // Inked trim is excluded from automatic silhouettes. Use its painted
        // border only on the exposed side, leaving the shingle joint clean.
        const edges = { left: inkedBorder && dx < 0, right: inkedBorder && dx > 0,
          bottom: ends.some(([, dy]) => dy > 0), top: ends.some(([, dy]) => dy < 0) };
        for (const face of faces) {
          if (ring && plane.shed) {
            // Keep the grain continuous along the shed beam, including across tile boundaries.
            appendSliced(surface, face, (vertex) => {
              const [across, along] = place(vertex);
              return [along, across];
            }, { s: extent.t, t: extent.s }, { left: edges.bottom, right: edges.top, bottom: edges.left, top: edges.right }, ring, true);
          } else if (ring) appendSliced(surface, face, place, extent, edges, ring);
          else append(surface, face, along);
        }
      }
    }
  }
  return surface.vertices.length ? [{ id: 'exterior-eave-boards', material: rake.material, position: [0, 0, 0], surface,
    roof: true, exteriorOnly: true, sunlit: true }] : [];
}

/**
 * Along the top of each outer front wall under a pitched roof, between its corner posts: a band of the kit's frieze
 * standing a pixel proud of the wall where the building has one, and a contact shadow on the wall below the band or the
 * wall head. Flat roofs carry their frieze on the parapet instead.
 */
function eaveFrieze(massing: ExteriorShape, kit: ArchitectureKit, tiles: Map<string, Tile>, depth: number): ShellPiece[] {
  const { pieces, members, shadows } = kit.appearance;
  const pixel = 1 / kit.pixelsPerTile;
  const material = members.frieze.thickness ? kit.materials.find(({ id }) => id === pieces.frieze) : undefined;
  const ring = material && ringOf(kit, material.id);
  const height = material ? members.frieze.thickness * pixel : 0;
  const shade = shadows.contactOpacity ? shadows.sillPixels * pixel : 0;
  if (!material && !shade) return [];
  const inset = (pieces.cornerPost || pieces.frame) ? Math.min(0.5, members.cornerPost.thickness * pixel) : 0;
  const surface: Surface = { vertices: [], tiles: [], texels: true };
  const result: ShellPiece[] = [];
  // Every south edge of a pitched roof whose wall head stands clear of the ground or of a lower roof in front, as a
  // tower above the main roof does, gathered into runs along one line at one height.
  const runs: { line: number; eave: number; from: number; to: number }[] = [];
  const edges = [...tiles.values()].flatMap(({ x, y, planes }) => {
    const point = { x: x + 0.5, y: y + 1 };
    const plane = exposed(planes, point);
    if ((!plane.x && !plane.y) || inHole(massing, x, y + 1)) return [];
    const ahead = tiles.get(key(x, y + 1));
    if (ahead && value(exposed(ahead.planes, point), point) > plane.eave - height - epsilon) return [];
    return [{ x, line: y + 1, eave: plane.eave }];
  }).sort((a, b) => a.line - b.line || a.eave - b.eave || a.x - b.x);
  for (const { x, line, eave } of edges) {
    const last = runs[runs.length - 1];
    if (last && last.line === line && last.eave === eave && last.to === x) last.to++;
    else runs.push({ line, eave, from: x, to: x + 1 });
  }
  for (const run of runs) {
    const from = run.from + inset, to = run.to - inset;
    if (to - from <= height) continue;
    // Centred on the wall's face, so half its thickness stands out of the wall.
    const base: Vector = [(from + to) / 2, run.eave - height, run.line - depth];
    if (ring) appendTrimBox(surface, ring, kit.pixelsPerTile, base, [1, 0, 0], [0, 1, 0], [0, 0, 1],
      [to - from, height, 2 * pixel], from, { left: true, right: true, bottom: true, top: true });
    else if (material)
      result.push(box(kit, material.id, [from, to], [run.line - pixel, run.line + pixel], run.eave - height, height, depth));
    // The shadow on the wall below, as under a window lintel.
    if (shade)
      result.push({ id: 'contact_shadow', exteriorOnly: true, contactShadow: [to - from, shade],
        position: [(from + to) / 2, run.eave - height - shade / 2, run.line + 0.004 - depth] });
  }
  if (surface.vertices.length)
    result.push({ id: 'exterior-eave-frieze', material: material!.id, position: [0, 0, 0], surface, exteriorOnly: true });
  return result;
}

/**
 * Trim under south eaves and along the exposed front and back edges of a shed. On a `rolled` roof, thatch, the edge is
 * a round roll of the trim material instead.
 */
function eaveTrim(kit: ArchitectureKit, tiles: Map<string, Tile>, depth: number, roll?: Profile): ShellPiece[] {
  const { roof: look, pieces, members } = kit.appearance;
  const trim = kit.geometry.find(({ id }) => id === pieces.eave);
  if (!trim || !members.eave.thickness || !look.overhang) return [];
  const [trimWidth, trimHeight, trimLength] = trim.sizeTiles;
  const eaveAt = (tile: Tile | undefined, dy: number) => {
    if (!tile || !dropsAway(tiles, tile, 0, dy)) return;
    const plane = exposed(tile.planes, { x: tile.x + 0.5, y: tile.y + (dy > 0 ? 1 : 0) });
    return plane.shed || (dy > 0 && plane.y < 0) ? plane : undefined;
  };
  const ring = ringOf(kit, trim.material!);
  const boards: Surface = { vertices: [], tiles: [], texels: true };
  const result = [...tiles.values()].flatMap((tile) => [-1, 1].flatMap((dy): ShellPiece[] => {
    const { x, y } = tile;
    const plane = eaveAt(tile, dy);
    if (!plane) return [];
    const band = (members.eave.thickness + (plane.shed ? 2 : 0)) / kit.pixelsPerTile;
    const line = y + (dy > 0 ? 1 : 0);
    const length = Math.hypot(1, plane.x);
    const position: Vector = [x + 0.5, value(plane, { x: x + 0.5, y: line }) - band,
      line + dy * look.overhang / 2 - depth];
    if (ring && roll) {
      const outer = line + dy * look.overhang;
      const at = (px: number): Vertex => [px, value(plane, { x: px, y: outer }), outer - depth];
      appendRoll(boards, ring, kit.pixelsPerTile, at(x), at(x + 1), [0, 0, dy], roll, band, x * length);
      return [];
    }
    if (ring) {
      // The board runs on along the eave and ends where the eave does.
      const ends = { bottom: true, left: !eaveAt(tiles.get(key(x - 1, y)), dy), right: !eaveAt(tiles.get(key(x + 1, y)), dy) };
      appendTrimBox(boards, ring, kit.pixelsPerTile, position, [1 / length, plane.x / length, 0],
        [-plane.x / length, 1 / length, 0], [0, 0, dy], [length, band, look.overhang], x * length, ends, plane.shed);
      return [];
    }
    return [{ id: trim.id, roof: true, exteriorOnly: true, turn: 1, position,
      roll: Math.atan(plane.x), scale: [look.overhang / trimWidth, band / trimHeight, length / trimLength] }];
  }));
  if (boards.vertices.length)
    result.push({ id: 'exterior-eave-trim', material: trim.material, position: [0, 0, 0], surface: boards, roof: true,
      exteriorOnly: true, sunlit: true });
  return result;
}
