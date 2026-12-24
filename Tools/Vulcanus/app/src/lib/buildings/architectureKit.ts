import { z } from 'zod';
import type { Building, BuildingOpening, WindowSize } from '../../types/building';
import { buildGrid, footprintEdges, footprintHeight, isFloor, isOpenAir, isWall, wallDirections, type Grid } from './grid';
import { courtyardProblem, courtyardWalls, courtyardWallTurn, floorName, floorPlan, planSize, type FloorPlan } from './plan';
import { findRegions, roomsByRegion } from './rooms';
import { stairFlight, stairPlanIssues } from './stairs';
import { appearanceSchema, initialKitAppearance, type KitAppearance, type MemberProfile } from './kitAppearance';
import type { WallTint } from './wallAdornments';
import { appendTrimBox, assembleExterior, exteriorProblems, ringOf } from './exterior';
import type { BuildingMaterial } from './buildingMaterial';
import { SEASONS, type Season } from '../seasons';
import { authoredRoofProfileSchema, detailSpriteSchema, roofProfileSchema } from './kitManifestEntries';

/** Art pixels of deck kept clear between roof props and any parapet. */
export const ROOF_PROP_CLEARANCE = 2;

const asset = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  category: z.string(),
  file: z.string().regex(/^[a-z0-9_-]+\/[a-z0-9_.-]+$/),
});
// Typed by hand: zod infers tuple elements as optional when strict mode is off, as in the build's type check.
const xyz = z.tuple([z.number(), z.number(), z.number()]) as unknown as z.ZodType<[number, number, number]>;
const xy = z.tuple([z.number(), z.number()]) as unknown as z.ZodType<[number, number]>;
/** A span along one axis, in art pixels, from low to high. */
const span = xy.refine(([from, to]) => from < to, 'A span runs from low to high.');
/** An axis-aligned box of a piece, in tiles and glTF axes, laid in one library material. */
const pieceBox = z.object({ material: z.string(), min: xyz, max: xyz });
export type PieceBox = z.infer<typeof pieceBox>;
const manifestSchema = z.object({
  version: z.literal(1),
  pixelsPerTile: z.literal(16),
  unitsPerTile: z.literal(1),
  upAxis: z.literal('Y'),
  /** The Blender file the geometry is exported from, relative to the manifest; the export writes `geometry`. */
  blend: z.string().regex(/\.blend$/).optional(),
  geometry: z.array(
    asset.extend({
      /** The library material the piece is laid in, unless it is painted. */
      material: z.string().optional(),
      /** A piece painted by hand: its texture, relative to the manifest, which its own UVs lay on it. */
      texture: z.string().regex(/^[a-z0-9_-]+\/[a-z0-9_.-]+\.png$/).optional(),
      sizeTiles: xyz, bounds: z.tuple([xyz, xyz]),
      /** The piece's parts, when it is made only of axis-aligned boxes. */
      boxes: z.array(pieceBox).optional(),
      /**
       * Written in Vulcanus: the span along each axis, in art pixels, that stretches to fit where the piece is laid,
       * such as a door surround's opening. What lies beyond a span moves with its end; what crosses it gets longer.
       * With `repeat`, the boxes inside the span across are copied to fill the length instead, as a railing's balusters are.
       */
      stretch: z.object({ x: span.optional(), y: span.optional(), repeat: z.boolean().optional() }).optional(),
    }).refine(({ material, texture }) => !material !== !texture, 'A piece has a material or a painted texture.'),
  ),
  /**
   * Cross-sections drawn in Blender: points in tiles, across and up from where the profile sits, from its outer end.
   * The kit's ridge caps, saddles and thatch rolls are swept along the roof from these.
   */
  profiles: z.array(roofProfileSchema).default([]),
  profileOverrides: z.array(authoredRoofProfileSchema).default([]),
  sprites: z.array(detailSpriteSchema),
});

/** A library material as a kit lays it: its texture's project path, its whole image size and its repeat in tiles. */
export type KitMaterial = Omit<BuildingMaterial, '$schema' | 'formatVersion' | 'name' | 'texture' | 'tilePixels' | 'folderPath'> & {
  file: string;
  pixels: [number, number];
  repeatTiles: [number, number];
};

export type ArchitectureManifest = z.infer<typeof manifestSchema>;
/** A kit's manifest and the material library, with every `file` a project-relative path. */
export type ArchitectureKit = Omit<ArchitectureManifest, 'profileOverrides'> & {
  profileOverrides?: ArchitectureManifest['profileOverrides'];
  exportedProfileIds?: string[];
  materials: KitMaterial[];
  floors: string[];
  appearance: KitAppearance;
};

export function kitMaterial(material: BuildingMaterial, pixelsPerTile: number): KitMaterial {
  const { texture, tilePixels, borderPixels = 0 } = material;
  return {
    id: material.id, category: material.category, file: texture,
    pixels: [tilePixels[0] + 2 * borderPixels, tilePixels[1] + 2 * borderPixels],
    repeatTiles: [tilePixels[0] / pixelsPerTile, tilePixels[1] / pixelsPerTile],
    ...(material.borderPixels && { borderPixels: material.borderPixels }),
    ...(material.inkedBorder && { inkedBorder: material.inkedBorder }),
    ...(material.ridgeCap && { ridgeCap: material.ridgeCap }),
    ...(material.roofWear && { roofWear: material.roofWear }),
    ...(material.verticalCourses && { verticalCourses: material.verticalCourses }),
    ...(material.ridge && { ridge: material.ridge }),
    ...(material.edges && { edges: material.edges }),
    ...(material.fallLine && { fallLine: material.fallLine }),
    ...(material.seasons && { seasons: material.seasons }),
  };
}

/** The kit as it looks in `season`: each material that has a texture for it shows that one. */
export function kitInSeason(kit: ArchitectureKit, season: Season): ArchitectureKit {
  return { ...kit, materials: kit.materials.map((material) => ({ ...material, file: material.seasons?.[season] ?? material.file })) };
}

/** The seasons in which some material of the kit shows a texture of its own. */
export function kitSeasons(kit: ArchitectureKit): Season[] {
  return SEASONS.filter((season) => kit.materials.some((material) => material.seasons?.[season]));
}

export function parseArchitectureKit(source: string, json: unknown, library: BuildingMaterial[]): ArchitectureKit {
  const manifest = manifestSchema.parse(json);
  for (const entries of [manifest.geometry, manifest.profiles, manifest.profileOverrides, manifest.sprites]) {
    if (new Set(entries.map(({ id }) => id)).size !== entries.length)
      throw new Error('The kit has duplicate asset IDs.');
  }
  // A new material without a texture yet cannot be laid.
  const materials = library.filter(({ texture }) => texture).map((material) => kitMaterial(material, manifest.pixelsPerTile));
  for (const piece of manifest.geometry) {
    for (const material of [...(piece.material ? [piece.material] : []), ...(piece.boxes ?? []).map((box) => box.material)])
      if (!materials.some(({ id }) => id === material))
        throw new Error(`Piece ${piece.id} references unknown material ${material}.`);
  }
  for (const material of materials) {
    if (material.ridgeCap && !materials.some(({ id, borderPixels }) => id === material.ridgeCap && borderPixels))
      throw new Error(`Material ${material.id} needs ridge cap ${material.ridgeCap} to be a bordered material.`);
  }
  const floors = materials.filter(({ category }) => category === 'floor').map(({ id }) => id);
  if (!floors.length) throw new Error('The material library needs a floor material.');
  const root = source.slice(0, source.lastIndexOf('/') + 1);
  const assets = {
    ...manifest,
    exportedProfileIds: manifest.profiles.map(({ id }) => id),
    profiles: [...new Map([...manifest.profiles, ...manifest.profileOverrides].map((entry) => [entry.id, entry])).values()],
    geometry: manifest.geometry.map((piece) => ({ ...piece, file: root + piece.file,
      ...(piece.texture && { texture: root + piece.texture }) })),
    sprites: manifest.sprites.map((sprite) => ({ ...sprite, file: root + sprite.file })),
    ...(manifest.blend && { blend: root + manifest.blend }),
    materials,
  };
  return { ...assets, floors, appearance: initialKitAppearance(assets) };
}

export const isKitManifestPath = (source: string) => /\.json$/i.test(source);

export interface ShellPiece {
  id: string;
  /**
   * Custom exterior surface triangles, in building coordinates. Texture coordinates count tiles of the material's
   * repeat, or with `texels` pixels of its whole image, border included.
   */
  surface?: { vertices: number[]; tiles: number[]; texels?: true;
    pickRanges?: { from: number; to: number; id: string }[] };
  /** The authored element that owns this mesh in the building editor. */
  pickId?: string;
  material?: string;
  /** Material for the vertical side faces, such as the outside edge of a floor slab. */
  edgeMaterial?: string;
  /** Coordinates in glTF axes, with the ground origin at the south-west footprint corner. */
  position: [number, number, number];
  turn?: number;
  /** Rotation in the plane of the façade, in radians. */
  roll?: number;
  scale?: [number, number, number];
  sprite?: true;
  /** A piece painted by hand, drawn with its own texture and texture coordinates. */
  painted?: true;
  /** A standing sprite that casts its silhouette as a sun shadow in the game camera. */
  castShadow?: true;
  /** Takes no sun shadow, like the plinth: its top lies in the house's own shadow and would show as a black line. */
  sunlit?: true;
  /**
   * Material that fills the transparent top corners of this sprite at the wall face, so
   * recessed arched art reads as an arched opening.
   */
  shoulders?: string;
  tint?: string;
  /** Weathering drawn from the piece's material, its texel columns shifted by `texelOffset` art pixels. */
  wallTint?: WallTint & { texelOffset: number };
  /** Width and height of a localized ambient shadow on the front wall. */
  contactShadow?: [number, number];
  /** Lays the contact shadow on a horizontal surface, darkest towards the wall. */
  flat?: true;
  exteriorOnly?: true;
  interiorOnly?: true;
  roof?: true;
  ridge?: true;
  floor?: number;
}

/** The cut each opening makes in the full-size interior walls. */
const windowSizes: Record<WindowSize, { width: number; bottom: number; top: number }> = {
  small: { width: 0.5, bottom: 1.45, top: 2.05 },
  medium: { width: 0.85, bottom: 1.15, top: 2.15 },
  large: { width: 1.2, bottom: 0.85, top: 2.3 },
};

/** The outside wall an opening is in, if any. */
export function exteriorSide(grid: Grid, { x, y }: Pick<BuildingOpening, 'x' | 'y'>) {
  if (x < 0 || x >= grid.width || y < 0 || y >= grid.depth) return;
  if (grid.footprint) {
    const edges = footprintEdges(grid, x, y);
    return isWall(grid, x, y) && edges.length === 1 ? edges[0].side : undefined;
  }
  if (y === 0) return 'north';
  if (y === grid.depth - 1) return 'south';
  if (x === 0) return 'west';
  if (x === grid.width - 1) return 'east';
}

function interiorDoorTurn(grid: Grid, x: number, y: number) {
  const alongX = isFloor(grid, x, y - 1) && isFloor(grid, x, y + 1);
  const alongY = isFloor(grid, x - 1, y) && isFloor(grid, x + 1, y);
  return alongX === alongY ? undefined : alongX ? 0 : 1;
}

function openingSpan(opening: BuildingOpening, center: number, interior = false) {
  const profile =
    opening.kind === 'window'
      ? windowSizes[opening.size]
      : { width: interior ? 0.85 : 1.2, bottom: 0, top: 2.2 };
  return {
    id: opening.id,
    start: center - profile.width / 2,
    end: center + profile.width / 2,
    bottom: profile.bottom,
    top: profile.top,
  };
}

function exteriorOpenings(
  grid: Grid,
  openings: BuildingOpening[],
  side: ReturnType<typeof exteriorSide>,
) {
  return openings
    .filter((opening) => exteriorSide(grid, opening) === side)
    .map((opening) =>
      openingSpan(opening, (side === 'east' || side === 'west' ? opening.y : opening.x) + 0.5),
    )
    .sort((a, b) => a.start - b.start);
}

export function architecturePlanProblems(building: Building, kit: ArchitectureKit): string[] {
  const errors = ['floor_slab', 'exterior_wall']
    .filter((id) => !kit.geometry.some((piece) => piece.id === id))
    .map((id) => `The kit is missing ${id}.`);
  for (const court of building.courtyards ?? []) {
    const issue = courtyardProblem({ ...planSize(building), courtyards: building.courtyards }, court);
    if (issue) errors.push(issue);
  }
  if (!building.floors.length) return [...errors, 'The 3D house needs a floor.'];
  if (!building.massing) errors.push('Choose Author massing in the Building inspector to build the exterior.');
  const material = building.roof?.material;
  if (material && !kit.materials.some(({ id, category }) => id === material && category === 'roof'))
    errors.push(`The kit has no roof material ${material}.`);
  if (
    building.floors.some((floor) => floor.innerWalls.length) &&
    !kit.geometry.some(({ id }) => id === 'interior_wall')
  )
    errors.push('The kit is missing interior_wall.');
  if (
    building.floors.some((floor) => floor.stairsUp) &&
    !kit.geometry.some(({ id }) => id === 'stairs')
  )
    errors.push('The kit is missing stairs.');
  const wallHeight = kit.geometry.find(({ id }) => id === 'exterior_wall')?.sizeTiles[1];
  errors.push(...exteriorProblems(building, kit));
  building.floors.forEach((_, index) => {
    const prefix = building.floors.length > 1 ? `${floorName(index)}: ` : '';
    for (const problem of architectureFloorProblems(building, index, building.floors[index].height ?? wallHeight))
      errors.push(prefix + problem);
  });
  return errors;
}

export function windowArt(kit: ArchitectureKit, size: WindowSize) {
  const { smallWindow, window, largeWindow } = kit.appearance.pieces;
  const asset = size === 'small' ? smallWindow : size === 'large' ? largeWindow || window : window;
  return kit.sprites.find(({ id, placement }) => id === asset && placement === 'wall');
}

function courtyardOpenings(plan: FloorPlan, wall: ReturnType<typeof courtyardWalls>[number]) {
  const sideways = Math.abs(wall.turn) === 1;
  return plan.openings.flatMap((opening) => {
    const along = sideways ? opening.y : opening.x;
    if ((sideways ? opening.x : opening.y) !== wall.cell || along < wall.start || along >= wall.end) return [];
    return [openingSpan(opening, along + 0.5, true)];
  }).sort((a, b) => a.start - b.start);
}

function architectureFloorProblems(building: Building, index: number, wallHeight: number | undefined) {
  const errors: string[] = [];
  const plan = floorPlan(building, index);
  const grid = buildGrid(plan);
  const regions = findRegions(grid);
  const { roomsIn } = roomsByRegion(plan, regions);
  if (
    !roomsIn.length ||
    roomsIn.some((rooms) => rooms.length !== 1) ||
    roomsIn.flat().length !== plan.rooms.length
  )
    errors.push('Place one room label in each floor area.');

  const exteriorDoors = plan.openings.filter(
    (opening) => opening.kind === 'door' && exteriorSide(grid, opening),
  );
  if (index === 0 && exteriorDoors.length !== 1) errors.push('The 3D house needs one entrance in an outside wall.');
  if (index > 0 && exteriorDoors.length) errors.push('Exterior doors belong on the ground floor.');

  const occupiedOpenings = new Set<string>();
  for (const opening of plan.openings) {
    const { x, y } = opening;
    const side = exteriorSide(grid, opening);
    const cell = `${x},${y}`;
    if (occupiedOpenings.has(cell))
      errors.push(`Multiple openings use the wall cell (${x}, ${y}).`);
    occupiedOpenings.add(cell);
    const courtWall = courtyardWallTurn(plan.courtyards, x, y);
    if (courtWall !== undefined) {
      if (opening.kind === 'door' && index > 0) errors.push('Courtyard doors belong on the ground floor.');
      continue;
    }
    if (
      !isWall(grid, x, y) ||
      (grid.footprint ? footprintEdges(grid, x, y).length > 1 :
        (x === 0 || x === grid.width - 1) && (y === 0 || y === grid.depth - 1))
    )
      errors.push(`Opening ${opening.id} needs a wall cell away from corners.`);
    else if (!side && (opening.kind !== 'door' || interiorDoorTurn(grid, x, y) === undefined))
      errors.push(
        `Opening ${opening.id} needs a straight wall between two rooms for a door or an exterior wall for a window.`,
      );
    const height = wallHeight !== undefined && plan.footprint ? footprintHeight(plan.footprint, x, y, wallHeight) : wallHeight;
    if (height !== undefined && openingSpan(opening, 0).top >= height)
      errors.push(`Opening ${opening.id} is too tall for the kit walls.`);
  }
  for (const side of plan.footprint ? [] : ['north', 'south', 'east', 'west'] as const) {
    const openings = exteriorOpenings(grid, plan.openings, side);
    for (let index = 1; index < openings.length; index++)
      if (openings[index].start < openings[index - 1].end)
        errors.push(
          `Openings ${openings[index - 1].id} and ${openings[index].id} overlap on the ${side} wall.`,
        );
  }
  for (const court of plan.courtyards ?? []) {
    for (const wall of courtyardWalls(court)) {
      let right = wall.start;
      for (const span of courtyardOpenings(plan, wall)) {
        if (span.start < right || span.end > wall.end || (wallHeight !== undefined && span.top >= wallHeight))
          errors.push(`Courtyard opening ${span.id} does not fit. Move it or choose a smaller window.`);
        right = span.end;
      }
    }
  }
  return errors;
}

/** The rise of each stair step, in tiles, and the side boards' width, in pixels. */
const STAIR_RISE = 0.25;
const STAIR_BOARD_PIXELS = 2;

/**
 * The cells the opening for the stairs up from floor `index` takes in the floor above: the flight's cells, and the
 * outer wall cells beside and behind it that the flight reaches into, since an outer wall's face stands inside its cell.
 */
export function stairOpening(building: Building, index: number) {
  const floor = floorPlan(building, index);
  const grid = buildGrid(floor);
  const { x, y } = floor.stairsUp!;
  const { run } = stairFlight(grid, floor.stairsUp!);
  const top = run.at(-1)!;
  const outer = (cx: number, cy: number) => isWall(grid, cx, cy) && (footprintEdges(grid, cx, cy).length > 0 ||
    cx === 0 || cy === 0 || cx === floor.width - 1 || cy === floor.depth - 1);
  const sides = [-1, 1].filter((dx) => run.every((cell) => isWall(grid, cell.x + dx, cell.y)) && outer(x + dx, y));
  const rows = outer(top.x, top.y - 1) ? [...run, { x, y: top.y - 1 }] : run;
  return rows.flatMap((cell) => [cell, ...sides.filter((dx) => outer(cell.x + dx, cell.y)).map((dx) => ({ x: cell.x + dx, y: cell.y }))]);
}

/**
 * The stairs up from floor `index`, rising its whole storey over their cells, and in a cutaway no higher than the back
 * wall; `id` names the piece.
 */
function stairsPiece(building: Building, index: number, kit: ArchitectureKit, id: string, cutHeight?: number): ShellPiece {
  const floor = floorPlan(building, index);
  const stairsUp = floor.stairsUp!;
  const { width, depth } = floor;
  const grid = buildGrid(floor);
  const size = (piece: string) => kit.geometry.find((entry) => entry.id === piece)!.sizeTiles;
  const [, slabHeight] = size('floor_slab');
  const [, stockWallHeight, wallThickness] = size('exterior_wall');
  const wallHeight = floor.height ?? stockWallHeight;
  const backWall = kit.appearance.interior.backWallHeight;
  const cut = (full: boolean, top: number) =>
    (cutHeight === undefined ? top : Math.min(top, full ? backWall : cutHeight));
  const baseHeight = building.floors.slice(0, index)
    .reduce((height, level) => height + (level.height ?? stockWallHeight) + slabHeight, 0);
  const { pieces: finish } = kit.appearance;
  const { x, y } = stairsUp;
  const { run } = stairFlight(grid, stairsUp);
  const pixel = 1 / kit.pixelsPerTile;
  // The flight meets the faces of the walls beside and behind it: an outer wall's face stands inside its own cell.
  const besideAll = (dx: number, dy: number) => run.every((cell) => isWall(grid, cell.x + dx, cell.y + dy));
  const outerCell = (cx: number, cy: number) => footprintEdges(grid, cx, cy).length > 0 ||
    cx === 0 || cy === 0 || cx === width - 1 || cy === depth - 1;
  const top = run[run.length - 1];
  const left = besideAll(-1, 0) ? x - (outerCell(x - 1, y) ? 1 - wallThickness : 0) : x;
  const right = besideAll(1, 0) ? x + 1 + (outerCell(x + 1, y) ? 1 - wallThickness : 0) : x + 1;
  const south = y + 1 - depth;
  const north = (isWall(grid, top.x, top.y - 1) ? top.y - (outerCell(top.x, top.y - 1) ? 1 - wallThickness : 0) : top.y)
    - depth;
  // The flight climbs the whole storey over its cells, and in the cutaway rises no higher than the back wall.
  const height = cut(true, wallHeight + slabHeight);
  const steps = Math.max(2, Math.round(height / STAIR_RISE));
  const [rise, tread] = [height / steps, (south - north) / steps];
  const side = STAIR_BOARD_PIXELS * pixel;
  const surface: NonNullable<ShellPiece['surface']> = { vertices: [], tiles: [] };
  const quad = (corners: [number, number, number][], uv: (corner: [number, number, number]) => [number, number]) => {
    for (const index of [0, 1, 2, 0, 2, 3]) {
      surface.vertices.push(...corners[index]);
      surface.tiles.push(...uv(corners[index]));
    }
  };
  const front = ([cx, h]: [number, number, number]): [number, number] => [cx, h];
  // Each riser and tread is one board across the stairs: the material's planks, half a tile wide with a seam pixel
  // at their start, are turned to run east–west, and each face stays inside one of them, so no seam crosses a step.
  const plank = (n: number, across: number) => (n % 4) / 2 + pixel + across;
  // Each step: a riser facing the room, then its tread, between the side boards.
  for (let i = 0; i < steps; i++) {
    const [near, far, low, high] = [south - i * tread, south - (i + 1) * tread, i * rise, (i + 1) * rise];
    quad([[left + side, low, near], [right - side, low, near], [right - side, high, near], [left + side, high, near]],
      ([cx, h]) => [plank(i, h - low), cx]);
    quad([[left + side, high, near], [right - side, high, near], [right - side, high, far], [left + side, high, far]],
      ([cx, , cz]) => [plank(i + 2, near - cz), cx]);
  }
  // A side board along each side, standing a pixel proud of the step edges, its end facing the room.
  for (const [from, to] of [[left, left + side], [right - side, right]]) {
    const [foot, head] = [rise + pixel, height + pixel];
    quad([[from, 0, south], [to, 0, south], [to, foot, south], [from, foot, south]], front);
    quad([[from, foot, south], [to, foot, south], [to, head, north], [from, head, north]],
      ([cx, h, cz]) => [cx, Math.hypot(cz - south, h - foot)]);
  }
  for (const vertex of surface.vertices.keys()) if (vertex % 3 === 1) surface.vertices[vertex] += baseHeight;
  return {
    id,
    material: finish.stairs || kit.geometry.find(({ id }) => id === 'stairs')!.material!,
    position: [0, 0, 0],
    surface,
  };
}

/**
 * One floor of the full-size interior: its slabs, walls cut by the openings, and stairs. With `cutHeight`, as the
 * game camera sees a room, only the walls along the north of a room stand, up to the kit's inside back wall height; the
 * others are cut down to `cutHeight`.
 */
function assembleFloor(building: Building, index: number, kit: ArchitectureKit, cutHeight?: number): ShellPiece[] {
  const floor = floorPlan(building, index);
  const { width, depth } = floor;
  const grid = buildGrid(floor);
  const regions = findRegions(grid);
  const { roomsIn } = roomsByRegion(floor, regions);
  /** The region a cell's floor shows: its own, or for a wall cell a neighbour's, beside it before below or above. */
  const regionNear = (x: number, y: number) => {
    for (const [dx, dy] of [[0, 0], [-1, 0], [1, 0], [0, 1], [0, -1], [-1, 1], [1, 1], [-1, -1], [1, -1]]) {
      const region = regions.regionAt[y + dy]?.[x + dx] ?? -1;
      if (region !== -1) return region;
    }
    return -1;
  };
  const size = (id: string) => kit.geometry.find((piece) => piece.id === id)!.sizeTiles;
  const [slabWidth, slabHeight, slabDepth] = size('floor_slab');
  const [, stockWallHeight, wallThickness] = size('exterior_wall');
  const wallHeight = floor.height ?? stockWallHeight;
  const halfWall = wallThickness / 2;
  const backWall = kit.appearance.interior.backWallHeight;
  const cut = (full: boolean, top: number) =>
    (cutHeight === undefined ? top : Math.min(top, full ? backWall : cutHeight));
  const baseHeight = building.floors.slice(0, index)
    .reduce((height, level) => height + (level.height ?? stockWallHeight) + slabHeight, 0);
  const lowerStairs = building.floors[index - 1]?.stairsUp;
  const shaft = lowerStairs ? stairOpening(building, index - 1) : [];
  const pieces: ShellPiece[] = [];
  const { pieces: finish } = kit.appearance;
  const stone = kit.materials.some(({ id }) => id === finish.foundation);
  const wallMaterial = finish.wall || kit.geometry.find(({ id }) => id === 'exterior_wall')!.material!;
  const slabEdge = index === 0 && stone ? finish.foundation : wallMaterial;
  const slab = (x: number, y: number, width: number, length: number, material: string) =>
    pieces.push({
      id: 'floor_slab',
      material,
      edgeMaterial: slabEdge,
      position: [x + width / 2, baseHeight - slabHeight, y + length / 2 - depth],
      scale: [width / slabWidth, 1, length / slabDepth],
    });
  const baseFloor = floor.rooms[0].floor;
  if (!shaft.length && !floor.footprint && !floor.courtyards?.length && floor.rooms.every((room) => room.floor === baseFloor))
    slab(0, 0, width, depth, baseFloor);
  else {
    for (const [y, row] of regions.regionAt.entries()) {
      const materialAt = (x: number) => {
        if (isOpenAir(grid, x, y) || shaft.some((cell) => cell.x === x && cell.y === y)) return undefined;
        const region = row[x] === -1 ? regionNear(x, y) : row[x];
        return region === -1 ? baseFloor : roomsIn[region][0].floor;
      };
      for (let x = 0; x < width;) {
        const material = materialAt(x);
        let end = x + 1;
        while (end < width && materialAt(end) === material) end++;
        if (material !== undefined) slab(x, y, end - x, 1, material);
        x = end;
      }
    }
  }

  const wall = (
    id: string,
    turn: number,
    across: number,
    start: number,
    end: number,
    thickness: number,
    openings: ReturnType<typeof openingSpan>[],
    bottom = 0,
    wallTop = wallHeight,
  ) => {
    const [sourceWidth, sourceHeight, sourceDepth] = size(id);
    const panel = (left: number, right: number, bottom: number, top: number) => {
      top = Math.min(top, wallTop);
      if (right <= left || top <= bottom) return;
      const center = (left + right) / 2;
      pieces.push({
        id,
        material: id === 'exterior_wall' ? finish.wall || undefined : undefined,
        position: turn
          ? [across, baseHeight + bottom, center - depth]
          : [center, baseHeight + bottom, across - depth],
        turn,
        scale: [
          (right - left) / sourceWidth,
          (top - bottom) / sourceHeight,
          thickness / sourceDepth,
        ],
      });
    };
    let cursor = start;
    for (const opening of openings) {
      panel(cursor, opening.start, bottom, wallTop);
      panel(opening.start, opening.end, bottom, opening.bottom);
      panel(opening.start, opening.end, opening.top, wallTop);
      cursor = opening.end;
    }
    panel(cursor, end, bottom, wallTop);
  };
  if (floor.footprint) {
    const heightAt = (x: number, y: number) => footprintHeight(floor.footprint!, x, y, wallHeight);
    for (let y = 0; y < depth; y++) for (let x = 0; x < width; x++) {
      if (isOpenAir(grid, x, y)) continue;
      const top = heightAt(x, y);
      for (const { dx, dy } of wallDirections) {
        const bottom = heightAt(x + dx, y + dy);
        if (bottom >= top) continue;
        const start = dx ? y : x;
        const across = dx ? x + (dx > 0 ? 1 - halfWall : halfWall) : y + (dy > 0 ? 1 - halfWall : halfWall);
        const opening = bottom === 0 && exteriorSide(grid, { x, y }) &&
          floor.openings.find((entry) => entry.x === x && entry.y === y);
        const span = opening ? openingSpan(opening, start + 0.5, true) : undefined;
        wall('exterior_wall', dx ? 1 : 0, across, start, start + 1, wallThickness,
          span ? [{ ...span, start: Math.max(start, span.start), end: Math.min(start + 1, span.end) }] : [], bottom,
          cut(dy < 0, top));
      }
    }
  } else {
    for (const side of ['north', 'south', 'west', 'east'] as const) {
      const turn = side === 'west' || side === 'east' ? 1 : 0;
      const across = side === 'north' || side === 'west' ? halfWall : (turn ? width : depth) - halfWall;
      wall('exterior_wall', turn, across, turn ? wallThickness : 0, turn ? depth - wallThickness : width, wallThickness,
        exteriorOpenings(grid, floor.openings, side), 0, cut(side === 'north', wallHeight));
    }
  }
  for (const court of floor.courtyards ?? [])
    for (const edge of courtyardWalls(court))
      // The court's south side is the north wall of the room beyond it.
      wall('exterior_wall', Math.abs(edge.turn) === 1 ? 1 : 0, edge.cell + 0.5, edge.start, edge.end, 1,
        courtyardOpenings(floor, edge), 0, cut(edge.turn === 2, wallHeight));

  const interiorOpenings = new Map(
    floor.openings
      .filter((opening) => !exteriorSide(grid, opening))
      .map((opening) => [`${opening.x},${opening.y}`, opening]),
  );
  const innerWall = (x: number, y: number) => y > 0 && y < depth - 1 && x > 0 && x < width - 1 &&
    isWall(grid, x, y) && !footprintEdges(grid, x, y).length && courtyardWallTurn(floor.courtyards, x, y) === undefined;
  const plainWall = (x: number, y: number) => innerWall(x, y) && !interiorOpenings.has(`${x},${y}`);
  /**
   * In the cutaway, a wall running south from the north wall to a door stands whole like the north wall it leaves:
   * its top runs on from the north wall's, and its end above the door shows the wall's height.
   */
  const standsWhole = (x: number, y: number) => {
    if (!plainWall(x, y)) return false;
    let north = y - 1;
    while (plainWall(x, north)) north--;
    if (!isWall(grid, x, north) || innerWall(x, north)) return false;
    let south = y + 1;
    while (plainWall(x, south)) south++;
    return interiorOpenings.get(`${x},${south}`)?.kind === 'door';
  };
  for (let y = 1; y < depth - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      if (!isWall(grid, x, y) || footprintEdges(grid, x, y).length ||
        courtyardWallTurn(floor.courtyards, x, y) !== undefined) continue;
      const opening = interiorOpenings.get(`${x},${y}`);
      const turn = opening?.kind === 'door' ? interiorDoorTurn(grid, x, y)! : 0;
      // Edge cells extend to meet the thinner exterior walls.
      const left = x === 1 ? wallThickness : x;
      const right = x === width - 2 ? width - wallThickness : x + 1;
      const top = y === 1 ? wallThickness : y;
      const bottom = y === depth - 2 ? depth - wallThickness : y + 1;
      const from = turn ? top : left;
      const to = turn ? bottom : right;
      const near = turn ? left : top;
      const far = turn ? right : bottom;
      const openings = opening?.kind === 'door'
        ? [openingSpan(opening, (turn ? y : x) + 0.5, true)] : [];
      // A wall cell with floor south of it is part of that room's north wall; one leading to a door stands whole too.
      wall('interior_wall', turn, (near + far) / 2, from, to, far - near, openings, 0,
        cut(isFloor(grid, x, y + 1) || standsWhole(x, y), wallHeight));
    }

  // The cutaway shows the inside of each room's north wall whole. It is lined with the room's wall material, panelled
  // below a rail (not across doors) and framed in timber like the outside: a skirting board along its foot, a beam
  // under its top, and posts where it ends against the walls running south.
  if (cutHeight !== undefined) {
    const { members, interior } = kit.appearance;
    const pixel = 1 / kit.pixelsPerTile;
    const panel = finish.wainscot ? pixel : 0;
    // Each member stands out of the wainscot panels, if any.
    const proud = (member: MemberProfile) => panel + member.projection * pixel;
    const [boxWidth, boxHeight, boxDepth] = size('exterior_wall');
    // A bordered material is laid as trim boxes, one surface per material, as on the outside; others scale the wall.
    const trim = new Map<string, NonNullable<ShellPiece['surface']>>();
    const box = (material: string, from: number, to: number, z: number, bottom: number, top: number, out: number,
      grain: boolean) => {
      if (!material || to <= from || top <= bottom) return;
      const position: [number, number, number] = [(from + to) / 2, baseHeight + bottom, z + out / 2 - depth];
      const ring = ringOf(kit, material);
      if (!ring) {
        pieces.push({ id: 'exterior_wall', material, position,
          scale: [(to - from) / boxWidth, (top - bottom) / boxHeight, out / boxDepth] });
        return;
      }
      if (!trim.has(material)) trim.set(material, { vertices: [], tiles: [], texels: true });
      appendTrimBox(trim.get(material)!, ring, kit.pixelsPerTile, position, [1, 0, 0], [0, 1, 0], [0, 0, 1],
        [to - from, top - bottom, out], from, { left: true, right: true, bottom: true, top: true }, grain);
    };
    const frame = (member: MemberProfile, from: number, to: number, z: number, bottom: number, top: number, grain: boolean) =>
      box(finish.frame, from, to, z, bottom, top, proud(member), grain);
    const outer = (x: number, y: number, side: 'north' | 'west' | 'east') => floor.footprint
      ? footprintEdges(grid, x, y).some((entry) => entry.side === side)
      : side === 'north' ? y === 0 : side === 'west' ? x === 0 : x === width - 1;
    const topAt = (x: number, y: number) =>
      Math.min(backWall, floor.footprint ? footprintHeight(floor.footprint, x, y, wallHeight) : wallHeight);
    type Face = { z: number; from: number; to: number; top: number; door: boolean };
    const faces: Face[] = [];
    /**
     * The wall material of the room whose north wall the cell is part of, or none for the kit's wall. Above an inner
     * wall or in a corner, each half of the cell lines the room on its side (`step` -1 west, 1 east).
     */
    const liningAt = (x: number, y: number, step: -1 | 1) => {
      const row = isFloor(grid, x, y) ? y : y + 1;
      const at = (column: number) => regions.regionAt[row]?.[column] ?? -1;
      const region = at(x) === -1 ? at(x + step) : at(x);
      return region === -1 ? '' : roomsIn[region][0].wall ?? '';
    };
    for (let y = 0; y < depth; y++)
      for (let x = 0; x < width; x++) {
        if (isOpenAir(grid, x, y)) continue;
        const opening = floor.openings.find((entry) => entry.x === x && entry.y === y);
        const door = opening?.kind === 'door';
        let face: Omit<Face, 'door'> | undefined;
        if (outer(x, y, 'north'))
          face = { z: y + wallThickness, from: x + (outer(x, y, 'west') ? wallThickness : 0),
            to: x + 1 - (outer(x, y, 'east') ? wallThickness : 0), top: topAt(x, y) };
        else if (y > 0 && y < depth - 1 && x > 0 && x < width - 1 && isWall(grid, x, y) && isFloor(grid, x, y + 1) &&
          !footprintEdges(grid, x, y).length && courtyardWallTurn(floor.courtyards, x, y) === undefined)
          face = { z: y === depth - 2 ? depth - wallThickness : y + 1, from: x === 1 ? wallThickness : x,
            to: x === width - 2 ? width - wallThickness : x + 1, top: Math.min(backWall, wallHeight) };
        // The end of a wall standing whole above a door; the kit's wall shows there, not either room's.
        const end = !face && standsWhole(x, y) && !standsWhole(x, y + 1);
        if (end) face = { z: y + 1, from: x, to: x + 1, top: Math.min(backWall, wallHeight) };
        if (!face) continue;
        faces.push({ ...face, door });
        // The room's wall material lines the face round its door or window.
        const hole = opening && openingSpan(opening, x + 0.5, !exteriorSide(grid, opening));
        const middle = x + 0.5;
        const line = (from: number, to: number, bottom: number, top: number) => {
          if (end) return;
          box(liningAt(x, y, -1), from, Math.min(to, middle), face.z, bottom, top, pixel / 2, false);
          box(liningAt(x, y, 1), Math.max(from, middle), to, face.z, bottom, top, pixel / 2, false);
        };
        if (!hole) line(face.from, face.to, 0, face.top);
        else {
          line(face.from, Math.max(face.from, hole.start), 0, face.top);
          line(Math.min(face.to, hole.end), face.to, 0, face.top);
          line(Math.max(face.from, hole.start), Math.min(face.to, hole.end), 0, hole.bottom);
          line(Math.max(face.from, hole.start), Math.min(face.to, hole.end), hole.top, face.top);
        }
      }
    /** Faces in a row at the same height joined into runs. */
    const runs = (list: Face[]) => [...list].sort((a, b) => a.z - b.z || a.from - b.from).reduce<Face[]>((joined, face) => {
      const last = joined.at(-1);
      if (last && Math.abs(last.z - face.z) < 1e-6 && Math.abs(last.to - face.from) < 1e-6 && last.top === face.top)
        last.to = face.to;
      else joined.push({ ...face });
      return joined;
    }, []);
    const { skirting, insideBeam, insidePost, rail } = members;
    const post = insidePost.thickness * pixel;
    for (const { z, from, to, top } of runs(faces)) {
      const beamBottom = top - insideBeam.thickness * pixel;
      frame(insideBeam, from, to, z, beamBottom, top, true);
      frame(insidePost, from, Math.min(to, from + post), z, 0, beamBottom, false);
      frame(insidePost, Math.max(from, to - post), to, z, 0, beamBottom, false);
    }
    const railTop = Math.min(interior.wainscotHeight, wallHeight);
    for (const { z, from, to } of runs(faces.filter(({ door }) => !door))) {
      box(finish.wainscot, from, to, z, 0, railTop, panel, false);
      if (finish.wainscot) frame(rail, from, to, z, railTop - rail.thickness * pixel, railTop, true);
      frame(skirting, from, to, z, 0, skirting.thickness * pixel, true);
    }
    for (const [material, surface] of trim)
      pieces.push({ id: 'interior-trim', material, position: [0, 0, 0], surface });
  }

  if (floor.stairsUp) pieces.push(stairsPiece(building, index, kit, 'stairs', cutHeight));
  // In the cutaway the flight from below shows in the opening it rises into.
  if (lowerStairs && cutHeight !== undefined) pieces.push(stairsPiece(building, index - 1, kit, 'stairs_below'));

  return pieces.map((piece) => ({ ...piece, floor: index }));
}

/** A loaded kit with the look its kit document currently gives it, saved or not. */
export function kitWithAppearance(kit: ArchitectureKit, appearance: KitAppearance | undefined): ArchitectureKit {
  return appearance ? { ...kit, appearance: appearanceSchema.parse(appearance) } : kit;
}

/** One floor of the interior as the game camera shows it inside, with walls other than north walls cut down. */
export function assembleInteriorCutaway(building: Building, kit: ArchitectureKit, index: number, cutHeight: number) {
  const problems = [
    ...architecturePlanProblems(building, kit),
    ...stairPlanIssues(building, false).map(({ message }) => message),
  ];
  if (problems.length) throw new Error(problems.join(' '));
  return assembleFloor(building, index, kit, cutHeight);
}

/** The full-size interior, shown in the cutaway, and the compact exterior built from the massing. */
export function assembleArchitectureShell(building: Building, kit: ArchitectureKit): ShellPiece[] {
  const problems = [
    ...architecturePlanProblems(building, kit),
    ...stairPlanIssues(building, false).map(({ message }) => message),
  ];
  if (problems.length) throw new Error(problems.join(' '));
  const interior = building.floors.flatMap((_, index) => assembleFloor(building, index, kit));
  return [...interior.map((piece) => ({ ...piece, interiorOnly: true as const })), ...assembleExterior(building, kit)];
}
