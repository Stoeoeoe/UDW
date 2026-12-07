import { z } from 'zod';
import type { Building, BuildingOpening, WindowSize } from '../../types/building';
import { buildGrid, footprintEdges, footprintHeight, isFloor, isOpenAir, isWall, wallDirections, type Grid } from './grid';
import { courtyardProblem, courtyardWalls, courtyardWallTurn, floorName, floorPlan, southEntrance, towerStart, wingWindowCell, type FloorPlan } from './plan';
import { findRegions, roomsByRegion } from './rooms';
import { stairFlight, stairPlanIssues } from './stairs';
import { compactCourtyard, compactTower, compactWing, exteriorFootprint } from './mapPlacement';
import { initialKitAppearance, type KitAppearance } from './kitAppearance';
import { layoutWallAdornments, type WallTint } from './wallAdornments';
import { assembleExterior, exteriorProblems } from './exterior';

/** Art pixels of deck kept clear between roof props and any parapet. */
export const ROOF_PROP_CLEARANCE = 2;

const asset = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  category: z.string(),
  file: z.string().regex(/^[a-z0-9_-]+\/[a-z0-9_.-]+$/),
});
const xyz = z.tuple([z.number(), z.number(), z.number()]);
const xy = z.tuple([z.number(), z.number()]);
const manifestSchema = z.object({
  version: z.literal(1),
  pixelsPerTile: z.literal(16),
  unitsPerTile: z.literal(1),
  upAxis: z.literal('Y'),
  geometry: z.array(
    asset.extend({ material: z.string(), sizeTiles: xyz, bounds: z.tuple([xyz, xyz]) }),
  ),
  materials: z.array(
    asset.extend({
      pixels: xy,
      repeatTiles: xy,
      filter: z.literal('nearest'),
      wrap: z.literal('repeat'),
    }),
  ),
  sprites: z.array(
    asset.extend({
      pixels: xy,
      anchorPixels: xy,
      sizeTiles: xy,
      placement: z.enum(['wall', 'billboard']),
      filter: z.literal('nearest'),
    }),
  ),
});

export type ArchitectureManifest = z.infer<typeof manifestSchema>;
export type ArchitectureKit = ArchitectureManifest & {
  root: string;
  floors: string[];
  appearance: KitAppearance;
};

export function parseArchitectureKit(source: string, json: unknown): ArchitectureKit {
  const manifest = manifestSchema.parse(json);
  for (const entries of [manifest.geometry, manifest.materials, manifest.sprites]) {
    if (new Set(entries.map(({ id }) => id)).size !== entries.length)
      throw new Error('The kit has duplicate asset IDs.');
  }
  for (const piece of manifest.geometry) {
    if (!manifest.materials.some(({ id }) => id === piece.material))
      throw new Error(`Piece ${piece.id} references unknown material ${piece.material}.`);
  }
  for (const material of manifest.materials) {
    const [width, height] = material.pixels;
    const [repeatX, repeatY] = material.repeatTiles;
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width <= 0 ||
      height <= 0 ||
      width !== repeatX * manifest.pixelsPerTile ||
      height !== repeatY * manifest.pixelsPerTile
    )
      throw new Error(
        `Material ${material.id} must have ${manifest.pixelsPerTile} texture pixels per tile.`,
      );
  }
  const floors = manifest.materials
    .filter(({ category }) => category === 'floor')
    .map(({ id }) => id);
  if (!floors.length) throw new Error('The kit needs a floor material.');
  return {
    ...manifest, root: source.slice(0, source.lastIndexOf('/') + 1), floors,
    appearance: initialKitAppearance(manifest),
  };
}

export const isKitManifestPath = (source: string) => /\.json$/i.test(source);

export interface ShellPiece {
  id: string;
  /** Custom exterior surface triangles, in building coordinates. */
  surface?: { vertices: number[]; tiles: number[] };
  material?: string;
  /** Material for the vertical side faces, such as the outside edge of a floor slab. */
  edgeMaterial?: string;
  /** Vertical rise per tile along the wing roof's exposed sloping edge. */
  roofVergeSlope?: number;
  /** Coordinates in glTF axes, with the ground origin at the south-west footprint corner. */
  position: [number, number, number];
  turn?: number;
  /** Rotation in the plane of the façade, in radians. */
  roll?: number;
  scale?: [number, number, number];
  /** A fitted gable cap above the stock wall bays, expressed as base width and ridge rise. */
  gable?: [number, number];
  /** Width, left and right heights, and thickness of a wall under a shed roof. */
  wingWall?: [number, number, number, number];
  wing?: true;
  tower?: true;
  sprite?: true;
  /** A horizontal timber whose grain runs along its length, like the rake boards. */
  alongGrain?: true;
  /** A standing sprite that casts its silhouette as a sun shadow in the game camera. */
  castShadow?: true;
  sill?: true;
  /**
   * Material that fills the transparent top corners of this sprite at the wall face, so
   * recessed arched art reads as an arched opening.
   */
  shoulders?: string;
  tint?: string;
  wallTint?: WallTint;
  /** Width and height of a localized ambient shadow on the front wall. */
  contactShadow?: [number, number];
  shadowSlope?: number;
  /** Lays the contact shadow on a horizontal surface, darkest towards the wall. */
  flat?: true;
  exteriorOnly?: true;
  interiorOnly?: true;
  roof?: true;
  ridge?: true;
  floor?: number;
}

const windowSizes: Record<WindowSize, { width: number; bottom: number; top: number }> = {
  small: { width: 0.5, bottom: 1.45, top: 2.05 },
  medium: { width: 0.85, bottom: 1.15, top: 2.15 },
  large: { width: 1.2, bottom: 0.85, top: 2.3 },
};

function exteriorSide(grid: Grid, { x, y }: Pick<BuildingOpening, 'x' | 'y'>) {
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
  const { kind } = building.roof;
  const shellIds = ['floor_slab', 'exterior_wall', ...(building.massing || kind === 'flat' ? [] : ['gable_roof'])];
  const errors = shellIds
    .filter((id) => !kit.geometry.some((piece) => piece.id === id))
    .map((id) => `The kit is missing ${id}.`);
  for (const court of building.courtyards ?? []) {
    const issue = courtyardProblem(building, court);
    const compact = compactCourtyard(building, court);
    if (issue) errors.push(issue);
    else if (compact.width < 1 || compact.depth < 1) errors.push('The courtyard needs at least one open map tile.');
  }
  if (!building.floors.length) return [...errors, 'The 3D house needs a floor.'];
  if (!building.massing && building.floors.some(({ footprint }) => footprint))
    errors.push('Painted floors need an authored compact exterior.');
  if (!building.massing && (kind === 'cross-gable' || !kit.appearance.roof.kinds.includes(kind)))
    errors.push(
      `Choose a ${kit.appearance.roof.kinds.map((name) => name.replace('-', ' ')).join(' or ')} roof for this kit.`,
    );
  if (
    building.roof.material &&
    !kit.materials.some(({ id, category }) => id === building.roof.material && category === 'roof')
  )
    errors.push(`The kit has no roof material ${building.roof.material}.`);
  if (building.chimney) errors.push('The 3D house does not support a chimney.');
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
  if (building.wing && building.floors.length) errors.push(...wingProblems(building, kit));
  if (building.tower) errors.push(...towerProblems(building, kit));
  if (building.massing) {
    errors.push(...exteriorProblems(building, kit));
    if (building.wing || building.tower || building.courtyards?.length)
      errors.push('Draw attachments and courts in the authored footprint instead of using the rectangular plan options.');
  }
  building.floors.forEach((_, index) => {
    const prefix = building.floors.length > 1 ? `${floorName(index)}: ` : '';
      for (const problem of architectureFloorProblems(building, index, building.floors[index].height ?? wallHeight, kit))
      errors.push(prefix + problem);
  });
  return errors;
}

function towerProblems(building: Building, kit: ArchitectureKit) {
  const tower = building.tower!;
  const start = towerStart(building);
  const end = start === undefined ? undefined : start + tower.width;
  const compact = compactTower(building);
  const issues: string[] = [];
  if (building.roof.kind !== 'front-gable') issues.push('An entrance tower needs a front-gable nave.');
  if (![tower.width, tower.depth, tower.levels].every(Number.isInteger) ||
      tower.width < 3 || tower.depth < 3 || tower.levels < 1 || tower.levels > 3)
    issues.push('The tower needs a bay at least 3 × 3 tiles and one to three levels above the nave.');
  if (start === undefined || start < 1 || end! >= building.width ||
      !compact || compact.x < 0 || compact.x + compact.width > exteriorFootprint(building).width)
    issues.push('Fit the tower around the entrance, between the front wall corners.');
  if (start !== undefined && building.floors[0].openings.some(({ kind, x, y }) =>
    kind === 'window' && y === building.depth - 1 && x >= start && x < end!))
    issues.push('Move front windows out from behind the entrance tower.');
  if (!kit.geometry.some(({ id }) => id === 'hip_roof')) issues.push('The kit is missing hip_roof for the tower.');
  if (tower.roofMaterial && !kit.materials.some(({ id, category }) => id === tower.roofMaterial && category === 'roof'))
    issues.push(`The kit has no tower roof material ${tower.roofMaterial}.`);
  if (tower.roofPitch !== undefined && (!Number.isFinite(tower.roofPitch) || tower.roofPitch < 0.25 || tower.roofPitch > 3))
    issues.push('The tower roof pitch must be between 0.25 and 3.');
  return issues;
}

function wingProblems(building: Building, kit: ArchitectureKit) {
  const { wing, width, depth } = building;
  if (!wing) return [];
  const { offset, span, projection, passage } = wing;
  const core = exteriorFootprint(building);
  const compact = compactWing(building)!;
  const errors: string[] = [];
  if (![offset, span, projection, passage].every(Number.isInteger) ||
      offset < 0 || span < 3 || projection < 2 || offset + span > depth)
    errors.push('The wing needs at least three wall tiles and must fit along the east wall.');
  const extent = (passage + 0.5) * core.depth / depth;
  const clear = 0.425 * core.depth / depth;
  const thickness = kit.geometry.find(({ id }) => id === 'exterior_wall')?.sizeTiles[2];
  if (passage <= offset || passage >= offset + span - 1 || passage === 0 || passage >= depth - 1 ||
      !isFloor(buildGrid(floorPlan(building, 0)), width - 2, passage))
    errors.push('Put the wing passage between its corners next to a clear room tile.');
  if (thickness !== undefined && span >= 3) {
    const inset = thickness * compact.depth / span;
    if (compact.width < 1 || extent - clear < compact.y + inset ||
        extent + clear > compact.y + compact.depth - inset)
      errors.push('The compact wing must leave room for the passage between its walls.');
  }
  if (building.floors[0].openings.some(({ x, y }) => x === width - 1 && y >= offset && y < offset + span))
    errors.push('Move the east wall openings away from the wing.');
  if (!wing.room.trim()) errors.push('Name the wing room.');
  if (!kit.floors.includes(wing.floor)) errors.push(`The kit has no wing floor ${wing.floor}.`);
  if (!kit.geometry.some(({ id }) => id === 'shed_roof')) errors.push('The kit is missing shed_roof.');
  let previousRight = width;
  for (const opening of wingWindows(building)) {
    const window = windowArt(kit, opening.size);
    const { facade, pieces, roof } = kit.appearance;
    const post = pieces.frame ? facade.postPixels : 0;
    const wallHeight = kit.geometry.find(({ id }) => id === 'exterior_wall')?.sizeTiles[1];
    if (!window) errors.push(`Choose a ${opening.size} window sprite for ${opening.id}.`);
    else {
      const pixel = projection / (compact.width * kit.pixelsPerTile);
      const half = (window.pixels[0] + facade.sillOverhangPixels) * pixel / 2;
      const center = opening.x + 0.5;
      if (window.pixels[0] < 3 || window.pixels[1] < 2 || center - half < previousRight ||
          center + half > width + projection - post * pixel)
        errors.push(`Wing window ${opening.id} needs space for its trim and neighbouring openings.`);
      previousRight = center + half;
      if (wallHeight !== undefined) {
        const base = pieces.foundation ? facade.plinthHeight : 0;
        const clear = (wallHeight * (1 - wingRoofFraction(roof.pitch)) - base) * kit.pixelsPerTile;
        if (window.pixels[1] + 2 * facade.sillHeightPixels >= clear)
          errors.push('The wing needs room for its window between the plinth and eave.');
      }
    }
  }
  return errors;
}

function wingWindows(building: Building) {
  return building.floors[0].openings
    .filter((opening): opening is Extract<BuildingOpening, { kind: 'window' }> =>
      opening.kind === 'window' && wingWindowCell(building, opening.x, opening.y))
    .sort((a, b) => a.x - b.x);
}

export function windowArt(kit: ArchitectureKit, size: WindowSize) {
  const { smallWindow, window, largeWindow } = kit.appearance.pieces;
  const asset = size === 'small' ? smallWindow : size === 'large' ? largeWindow || window : window;
  return kit.sprites.find(({ id, placement }) => id === asset && placement === 'wall');
}

function courtyardOpenings(plan: FloorPlan, wall: ReturnType<typeof courtyardWalls>[number], kit: ArchitectureKit,
  pixel: number) {
  const sideways = Math.abs(wall.turn) === 1;
  return plan.openings.flatMap((opening) => {
    const along = sideways ? opening.y : opening.x;
    if ((sideways ? opening.x : opening.y) !== wall.cell || along < wall.start || along >= wall.end) return [];
    const center = along + 0.5;
    const span = openingSpan(opening, center, true);
    const art = opening.kind === 'window' ? windowArt(kit, opening.size) : undefined;
    if (!art) return [{ span, center, art }];
    const half = (art.pixels[0] - 2) * pixel / 2;
    const height = (art.pixels[1] - 1) / kit.pixelsPerTile;
    const bottom = (span.bottom + span.top - height) / 2;
    return [{ center, art, span: { ...span, start: center - half, end: center + half, bottom, top: bottom + height } }];
  }).sort((a, b) => a.center - b.center);
}

function wingRoofFraction(pitch: number) {
  return Math.min(pitch / 3, 0.5);
}

function architectureFloorProblems(
  building: Building,
  index: number,
  wallHeight: number | undefined,
  kit: ArchitectureKit,
) {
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
  if (
    index === 0 &&
    (exteriorDoors.length !== 1 || exteriorSide(grid, exteriorDoors[0]) !== 'south')
  )
    errors.push('The 3D house needs one entrance in the south wall.');
  if (index > 0 && exteriorDoors.length) errors.push('Exterior doors belong on the ground floor.');

  const occupiedOpenings = new Set<string>();
  for (const opening of plan.openings) {
    const { x, y } = opening;
    const side = exteriorSide(grid, opening);
    const cell = `${x},${y}`;
    if (occupiedOpenings.has(cell))
      errors.push(`Multiple openings use the wall cell (${x}, ${y}).`);
    occupiedOpenings.add(cell);
    if (opening.kind === 'window' && wingWindowCell(plan, x, y)) continue;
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
  const exterior = exteriorFootprint(building);
  for (const court of plan.courtyards ?? []) {
    for (const wall of courtyardWalls(court)) {
      const pixel = (Math.abs(wall.turn) === 1 ? plan.depth / exterior.depth : plan.width / exterior.width) /
        kit.pixelsPerTile;
      let right = wall.start;
      for (const { span } of courtyardOpenings(plan, wall, kit, pixel)) {
        if (span.start < right || span.end > wall.end || span.end <= span.start ||
            span.bottom < 0 || span.top <= span.bottom || (wallHeight !== undefined && span.top >= wallHeight))
          errors.push(`Courtyard opening ${span.id} does not fit. Move it or choose a smaller window.`);
        right = span.end;
      }
    }
  }
  return errors;
}

function assembleFloor(building: Building, index: number, kit: ArchitectureKit, towerBay = false): ShellPiece[] {
  const { width, depth } = building;
  const floor = floorPlan(building, index);
  const grid = buildGrid(floor);
  const regions = findRegions(grid);
  const { roomsIn } = roomsByRegion(floor, regions);
  const size = (id: string) => kit.geometry.find((piece) => piece.id === id)!.sizeTiles;
  const [slabWidth, slabHeight, slabDepth] = size('floor_slab');
  const [, stockWallHeight, wallThickness] = size('exterior_wall');
  const wallHeight = floor.height ?? stockWallHeight;
  const halfWall = wallThickness / 2;
  const baseHeight = building.floors.slice(0, index)
    .reduce((height, level) => height + (level.height ?? stockWallHeight) + slabHeight, 0);
  const lowerStairs = building.floors[index - 1]?.stairsUp;
  const shaft = lowerStairs ? stairFlight(lowerStairs).run : [];
  const pieces: ShellPiece[] = [];
  const [wallWidth] = size('exterior_wall');
  const { facade, pieces: finish, shadows } = kit.appearance;
  const trimOffset = facade.trimProjection;
  const stone = kit.materials.some(({ id }) => id === finish.foundation);
  const { width: outsideWidth, depth: outsideDepth } = exteriorFootprint(building);
  const pixelX = width / (outsideWidth * kit.pixelsPerTile);
  const pixelZ = depth / (outsideDepth * kit.pixelsPerTile);
  const pixelY = 1 / kit.pixelsPerTile;
  const wallMaterial = finish.wall || kit.geometry.find(({ id }) => id === 'exterior_wall')!.material;
  // Outside, the slab edge reads as the house base rather than the room's floor covering.
  const slabEdge = index === 0 && stone ? finish.foundation : wallMaterial;
  // Sills and the door surround are dressed stone, without the foundation's coursing.
  const trim = finish.trim || finish.foundation;
  const slab = (x: number, y: number, width: number, length: number, material: string) =>
    pieces.push({
      id: 'floor_slab',
      material,
      edgeMaterial: slabEdge,
      position: [x + width / 2, baseHeight - slabHeight, y + length / 2 - depth],
      scale: [width / slabWidth, 1, length / slabDepth],
    });

  // Front openings are cut to their artwork, inside its one-texel transparent border at the
  // sides and bottom, and sit back into the wall with one texture pixel of backing behind them.
  // The top row stays open for arch tips.
  const recess = wallThickness - pixelZ;
  // In the fixed view, the head of the opening hides this much of the recessed art.
  const recessRise = (recess / pixelZ) * pixelY;
  const front = (floor.footprint ? [] : floor.openings)
    .filter((opening) => exteriorSide(grid, opening) === 'south' &&
      !(building.tower && index === 0 && opening.kind === 'door'))
    .flatMap((opening) => {
      const art = opening.kind === 'door'
        ? kit.sprites.find(({ id, placement }) => id === finish.door && placement === 'wall')
        : windowArt(kit, opening.size);
      if (!art) return [];
      const center = opening.x + 0.5;
      const openWidth = (art.pixels[0] - 2) * pixelX;
      const openHeight = (art.pixels[1] - 1) * pixelY;
      const profile = openingSpan(opening, center);
      const bottom = opening.kind === 'door' ? 0 : (profile.bottom + profile.top - openHeight) / 2;
      const span = {
        id: opening.id,
        start: center - openWidth / 2,
        end: center + openWidth / 2,
        bottom,
        top: bottom + openHeight + recessRise,
      };
      return [{ opening, art, center, span }];
    });
  const spanOf = (opening: BuildingOpening) =>
    front.find((entry) => entry.opening === opening)?.span ?? openingSpan(opening, opening.x + 0.5);
  const baseFloor = floor.rooms[0].floor;
  if (!shaft.length && !floor.footprint && !floor.courtyards?.length && floor.rooms.every((room) => room.floor === baseFloor))
    slab(0, 0, width, depth, baseFloor);
  else {
    for (const [y, row] of regions.regionAt.entries()) {
      const materialAt = (x: number) =>
        isOpenAir(grid, x, y) || shaft.some((cell) => cell.x === x && cell.y === y)
          ? undefined
          : row[x] === -1
            ? baseFloor
            : roomsIn[row[x]][0].floor;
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
    openings: ReturnType<typeof exteriorOpenings>,
    bottom = 0,
    top = wallHeight,
  ) => {
    const [sourceWidth, sourceHeight, sourceDepth] = size(id);
    const panel = (left: number, right: number, bottom: number, top: number) => {
      if (right <= left || top <= bottom) return;
      const center = (left + right) / 2;
      pieces.push({
        id,
        material: id === 'exterior_wall' ? kit.appearance.pieces.wall || undefined : undefined,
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
      panel(cursor, opening.start, bottom, top);
      panel(opening.start, opening.end, bottom, opening.bottom);
      panel(opening.start, opening.end, opening.top, top);
      cursor = opening.end;
    }
    panel(cursor, end, bottom, top);
  };
  const plinth = index === 0 && stone ? facade.plinthHeight : 0;
  const hasFrame = kit.materials.some(({ id }) => id === finish.frame);
  // Under a flat roof the frieze runs along the parapet instead of the wall top.
  const frieze = building.roof.kind !== 'flat' && kit.materials.some(({ id }) => id === finish.frieze)
    ? facade.friezePixels * pixelY
    : 0;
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
          span ? [{ ...span, start: Math.max(start, span.start), end: Math.min(start + 1, span.end) }] : [], bottom, top);
      }
    }
  }
  for (const side of ['north', 'south', 'west', 'east'] as const) {
    if (floor.footprint) break;
    if (towerBay && side === 'north') continue;
    const turn = side === 'west' || side === 'east' ? 1 : 0;
    const across =
      side === 'north' || side === 'west' ? halfWall : (turn ? width : depth) - halfWall;
    const start = turn && !towerBay ? wallThickness : 0;
    const end = turn ? depth - wallThickness : width;
    const openings = exteriorOpenings(grid, floor.openings, side)
      .map((span) => front.find((entry) => entry.span.id === span.id)?.span ?? span)
      .sort((a, b) => a.start - b.start);
    wall(
      'exterior_wall', turn, across, start, end, wallThickness,
      side === 'east' && index === 0 && building.wing
        ? [...openings, openingSpan({ id: '', kind: 'door', x: width - 1, y: building.wing.passage },
          building.wing.passage + 0.5, true)].sort((a, b) => a.start - b.start)
        : openings,
    );
    const { adornments } = kit.appearance;
    if (index !== 0 || (!adornments.rules.length && !adornments.weathering.strength)) continue;

    const south = side === 'south';
    const pixel = turn ? pixelZ : pixelX;
    const wallBase = south ? plinth : 0;
    const wallTop = wallHeight - (south ? (hasFrame ? facade.beamHeight : 0) + frieze : 0);
    const corner = south && hasFrame ? facade.postPixels * pixel : pixel;
    const outwardTurn = { south: 0, north: 2, west: -1, east: 1 }[side];
    const alongSign = south || side === 'west' ? 1 : -1;
    const holes = openings.map((span) => {
      const door = floor.openings.find(({ id }) => id === span.id)!.kind === 'door';
      const margin = south && stone
        ? (door ? facade.jambWidthPixels : facade.sillOverhangPixels / 2) * pixel
        : 0;
      return {
        left: (span.start - margin) / pixel, right: (span.end + margin) / pixel,
        bottom: span.bottom / pixelY - (south && stone && !door ? facade.sillHeightPixels : 0),
        top: span.top / pixelY + (south && stone && door ? facade.jambDepthPixels + facade.jambWidthPixels : 0),
      };
    });
    if (side === 'east' && building.wing)
      holes.push({
        left: building.wing.offset / pixel, right: (building.wing.offset + building.wing.span) / pixel,
        bottom: 0, top: wallTop / pixelY,
      });
    const position = (along: number, up: number, offset: number): ShellPiece['position'] => turn
      ? [side === 'west' ? -offset : width + offset, up * pixelY, along * pixel - depth]
      : [along * pixel, up * pixelY, south ? offset : -depth - offset];
    const entrance = south
      ? floor.openings.find((opening) => opening.kind === 'door' && exteriorSide(grid, opening) === side)!
      : undefined;
    const { decorations, tint } = layoutWallAdornments({
      key: `${building.id}/${side}`, side, adornments, sprites: kit.sprites, openings: holes,
      entrance: entrance && (entrance.x + 0.5) / pixel,
      reverse: alongSign < 0,
      bounds: {
        left: (start + corner) / pixel, right: (end - corner) / pixel,
        bottom: wallBase / pixelY, top: wallTop / pixelY - 1,
      },
    });
    if (tint) {
      pieces.push({
        id: 'wall_weathering', wallTint: tint, turn: outwardTurn, exteriorOnly: true,
        position: position(tint.left + tint.width / 2, tint.bottom + tint.height / 2, 0.001),
      });
    }
    for (const { art, box } of decorations) {
      const [ax, ay] = art.anchorPixels;
      const along = (alongSign > 0 ? box.left : box.right) + alongSign * ax;
      pieces.push({
        id: art.id, position: position(along, box.top - ay - 1, 0.002),
        turn: outwardTurn, sprite: true, exteriorOnly: true,
      });
      // Ornaments project from the wall, so like the sills they shade the wall just below them.
      // The sprite's bottom texel row is transparent, so its visible base is one pixel above the box.
      if (art.category === 'ornament' && shadows.contactOpacity) {
        const shadowHeight = shadows.sillPixels;
        pieces.push({
          id: 'contact_shadow', position: position((box.left + box.right) / 2, box.bottom + 1 - shadowHeight / 2, 0.003),
          turn: outwardTurn, contactShadow: [(box.right - box.left) * pixel, shadowHeight * pixelY], exteriorOnly: true,
        });
      }
    }
  }

  const detailBlock = (
    material: string, x: number, y: number, z: number,
    blockWidth: number, blockHeight: number, blockDepth: number, sill?: true,
  ) => {
    const piece: ShellPiece = {
      id: 'exterior_wall',
      material,
      position: [x, baseHeight + y, z],
      scale: [blockWidth / wallWidth, blockHeight / wallHeight, blockDepth / wallThickness],
      sill,
      exteriorOnly: true,
    };
    pieces.push(piece);
    return piece;
  };
  const shadeBelow = (
    x: number, top: number, shadowWidth: number, shadowHeight: number, z = 0.004,
  ) => {
    if (!shadowHeight || !shadows.contactOpacity) return;
    pieces.push({
      id: 'contact_shadow',
      position: [x, baseHeight + top - shadowHeight / 2, z],
      contactShadow: [shadowWidth, shadowHeight],
      exteriorOnly: true,
    });
  };
  // A quarter roll turns the downward fade sideways, away from the casting edge.
  const shadeBeside = (
    edge: number, toward: -1 | 1, bottom: number, top: number, shadowWidth: number, z = 0.004,
  ) => {
    if (!shadowWidth || top <= bottom || !shadows.contactOpacity) return;
    pieces.push({
      id: 'contact_shadow',
      position: [edge + toward * shadowWidth / 2, baseHeight + (bottom + top) / 2, z],
      roll: toward * Math.PI / 2,
      contactShadow: [top - bottom, shadowWidth],
      exteriorOnly: true,
    });
  };
  const sideShadow = shadows.sidePixels * pixelX;
  const band = (material: string, left: number, right: number, y: number, height: number) =>
    detailBlock(material, (left + right) / 2, y, -halfWall + trimOffset, right - left, height, wallThickness);
  for (const { opening, art, center, span: { start, end, bottom, top } } of front) {
    const openWidth = end - start;
    const visibleTop = top - recessRise;
    // The cutaway removes this backing and the artwork to expose the actual opening.
    pieces.push({
      id: 'exterior_wall',
      material: finish.wall || undefined,
      position: [center, baseHeight + bottom, -(wallThickness + recess) / 2],
      scale: [openWidth / wallWidth, (top - bottom) / wallHeight, pixelZ / wallThickness],
      exteriorOnly: true,
    });
    // The head and reveals shade the recessed art.
    const back = -recess + 0.004;
    shadeBelow(center, visibleTop, openWidth, shadows.sidePixels * pixelY, back);
    shadeBeside(start, 1, bottom, visibleTop, sideShadow, back);
    shadeBeside(end, -1, bottom, visibleTop, sideShadow, back);
    if (stone) {
      if (opening.kind === 'door') {
        const stepDepth = facade.stepDepthPixels * pixelZ;
        // The step runs back into the recess as the threshold, just above the floor slab.
        const stepFront = stepDepth - pixelZ / 2;
        const stepWidth = openWidth + facade.stepExtraWidthPixels * pixelX;
        if (stepDepth) {
          detailBlock(finish.foundation, center, -slabHeight, (stepFront - recess) / 2,
            stepWidth, slabHeight + 0.002, stepFront + recess);
          // The nosing shades the riser, and the doorway shades the tread behind it.
          shadeBelow(center, 0, stepWidth, slabHeight, stepFront + 0.004);
          // Only the threshold and the first tread texel, so the lit tread stays brighter than the riser.
          const tread = recess + pixelZ;
          if (shadows.contactOpacity)
            pieces.push({
              id: 'contact_shadow',
              position: [center, baseHeight + 0.004, tread / 2 - recess],
              contactShadow: [stepWidth, tread],
              flat: true,
              exteriorOnly: true,
            });
        }
        // A stone surround stands proud of the wall around the doorway. Its head is raised by
        // the projection so that, in the fixed view, it meets the opening without covering the door.
        const jamb = facade.jambWidthPixels * pixelX;
        const proud = facade.jambDepthPixels * pixelZ;
        const lift = facade.jambDepthPixels * pixelY;
        if (jamb) {
          const surround = (left: number, right: number, y: number, height: number) =>
            detailBlock(trim, (left + right) / 2, y, (proud - wallThickness) / 2,
              right - left, height, wallThickness + proud);
          surround(start - jamb, start, 0, top + lift);
          surround(end, end + jamb, 0, top + lift);
          surround(start - jamb, end + jamb, top + lift, facade.jambWidthPixels * pixelY);
          shadeBeside(start - jamb, -1, plinth, top + lift, sideShadow);
          shadeBeside(end + jamb, 1, plinth, top + lift, sideShadow);
        }
      } else {
        // The sill fills the bottom of the recess and projects from the wall beneath the art.
        const sill = openWidth + facade.sillOverhangPixels * pixelX;
        const sillHeight = facade.sillHeightPixels * pixelY;
        const sillFront = trimOffset + facade.sillDepthPixels * pixelZ;
        if (sillHeight) {
          detailBlock(trim, center, bottom - sillHeight, (sillFront - recess) / 2,
            sill, sillHeight + 0.002, sillFront + recess, true);
          shadeBelow(center, bottom - sillHeight, sill + pixelX, shadows.sillPixels * pixelY);
        }
      }
    }
    // The transparent bottom texel row of the art drops below the threshold or sill.
    pieces.push({
      id: art.id,
      position: [center, baseHeight + bottom - pixelY, -recess + 0.002],
      sprite: true,
      exteriorOnly: true,
    });
    // At the wall face, raised by the recess so its texels line up with the art in the fixed view.
    const framed = opening.kind === 'door' && stone && facade.jambWidthPixels;
    pieces.push({
      id: art.id,
      position: [center, baseHeight + bottom - pixelY + recessRise, 0.003],
      sprite: true,
      shoulders: framed ? trim : wallMaterial,
      exteriorOnly: true,
    });
  }
  if (plinth) {
    const door = floor.openings.find(
      (opening) => opening.kind === 'door' && exteriorSide(grid, opening) === 'south',
    )!;
    const { start, end } = spanOf(door);
    const jamb = front.some((entry) => entry.opening === door) ? facade.jambWidthPixels * pixelX : 0;
    // The plinth stands proud of the wall so its lit top edge shows in the fixed view.
    const plinthFront = trimOffset + facade.plinthDepthPixels * pixelZ;
    for (const [left, right] of [[0, start - jamb], [end + jamb, width]])
      detailBlock(finish.foundation, (left + right) / 2, 0, (plinthFront - wallThickness) / 2,
        right - left, plinth, wallThickness + plinthFront);
  }
  if (hasFrame) {
    const beam = Math.min(facade.beamHeight, wallHeight);
    const post = Math.min(facade.postPixels * pixelX, width / 2);
    if (beam) {
      // Below another storey the beam also covers the face of the floor slab above, so the frame
      // reads as one timber girt that the posts above and below meet.
      const slabAbove = index < building.floors.length - 1 ? slabHeight : 0;
      band(finish.frame, 0, width, wallHeight - beam, beam + slabAbove).alongGrain = true;
      shadeBelow(width / 2, wallHeight - beam, width, shadows.beamPixels * pixelY);
    }
    const postHeight = wallHeight - beam - plinth;
    if (post && postHeight > 0) {
      const postDepth = Math.min(facade.postPixels * pixelZ, depth / 2);
      for (const x of [(post - trimOffset) / 2, width - (post - trimOffset) / 2]) {
        detailBlock(finish.frame, x, plinth, (trimOffset - postDepth) / 2,
          post + trimOffset, postHeight, postDepth + trimOffset);
        if (!towerBay) {
          detailBlock(finish.frame, x, plinth, -depth + (postDepth - trimOffset) / 2,
            post + trimOffset, postHeight, postDepth + trimOffset);
        }
      }
      shadeBeside(post, 1, plinth, wallHeight - beam, sideShadow);
      shadeBeside(width - post, -1, plinth, wallHeight - beam, sideShadow);
    }
  }
  // A band of glazed tiles runs along the top of the front wall, below any beam.
  if (frieze) {
    const top = wallHeight - (hasFrame ? Math.min(facade.beamHeight, wallHeight) : 0);
    band(finish.frieze, 0, width, top - frieze, frieze);
  }

  for (const court of floor.courtyards ?? []) {
    for (const edge of courtyardWalls(court)) {
      const sideways = Math.abs(edge.turn) === 1;
      const outward = edge.turn === 0 || edge.turn === 1 ? 1 : -1;
      const alongSign = edge.turn === 0 || edge.turn === -1 ? 1 : -1;
      const pixel = sideways ? pixelZ : pixelX;
      const depthPixel = sideways ? pixelX : pixelZ;
      const openings = courtyardOpenings(floor, edge, kit, pixel);
      wall('exterior_wall', sideways ? 1 : 0, edge.cell + 0.5, edge.start, edge.end, 1,
        openings.map(({ span }) => span));
      const position = (along: number, up: number, offset: number): ShellPiece['position'] => sideways
        ? [edge.face + outward * offset, baseHeight + up, along - depth]
        : [along, baseHeight + up, edge.face + outward * offset - depth];
      const projection = trimOffset + facade.sillDepthPixels * depthPixel;
      const sillHeight = trim && projection ? facade.sillHeightPixels * pixelY : 0;
      for (const { art, span, center } of openings) {
        if (!art) continue;
        const [anchorX, anchorY] = art.anchorPixels;
        pieces.push({
          id: art.id, sprite: true, turn: edge.turn, exteriorOnly: true,
          position: position(
            center + alongSign * (anchorX - art.pixels[0] / 2) * pixel,
            span.bottom + (art.pixels[1] - anchorY - 2) * pixelY,
            -depthPixel / 2,
          ),
        });
        if (sillHeight) {
          const sillWidth = span.end - span.start + facade.sillOverhangPixels * pixel;
          pieces.push({
            id: 'exterior_wall', material: trim, turn: edge.turn, sill: true, exteriorOnly: true,
            position: position(center, span.bottom - sillHeight, projection / 2),
            scale: [sillWidth / wallWidth, sillHeight / wallHeight, projection / wallThickness],
          });
          const shade = shadows.sillPixels * pixelY;
          if (shade && shadows.contactOpacity) pieces.push({
            id: 'contact_shadow', turn: edge.turn, contactShadow: [sillWidth, shade], exteriorOnly: true,
            position: position(center, span.bottom - sillHeight - shade / 2, 0.004),
          });
        }
      }
      const { adornments } = kit.appearance;
      if (!adornments.rules.some(({ walls }) => walls.includes('courtyard'))) continue;
      const { decorations, tint } = layoutWallAdornments({
        key: `${building.id}/courtyard/${court.x}/${court.y}/${index}/${edge.turn}`,
        side: 'courtyard', adornments, sprites: kit.sprites, reverse: alongSign < 0,
        bounds: { left: edge.start / pixel, right: edge.end / pixel, bottom: 0, top: wallHeight / pixelY },
        openings: openings.map(({ art, span }) => {
          const margin = art ? facade.sillOverhangPixels / 2 : 0;
          return {
            left: span.start / pixel - margin, right: span.end / pixel + margin,
            bottom: (span.bottom - (art ? sillHeight : 0)) / pixelY, top: span.top / pixelY,
          };
        }),
      });
      if (tint) pieces.push({
        id: 'wall_weathering', wallTint: tint, turn: edge.turn, exteriorOnly: true,
        position: position((tint.left + tint.width / 2) * pixel, (tint.bottom + tint.height / 2) * pixelY, 0.001),
      });
      for (const { art, box } of decorations) {
        const [ax, ay] = art.anchorPixels;
        const along = (alongSign > 0 ? box.left : box.right) + alongSign * ax;
        pieces.push({
          id: art.id, sprite: true, turn: edge.turn, exteriorOnly: true,
          position: position(along * pixel, (box.top - ay - 1) * pixelY, 0.002),
        });
      }
    }
  }

  const interiorOpenings = new Map(
    floor.openings
      .filter((opening) => !exteriorSide(grid, opening))
      .map((opening) => [`${opening.x},${opening.y}`, opening]),
  );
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
      wall('interior_wall', turn, (near + far) / 2, from, to, far - near, openings);
    }

  if (floor.stairsUp) {
    const [sourceWidth, sourceHeight, sourceDepth] = size('stairs');
    const { x, y } = floor.stairsUp;
    const { run } = stairFlight(floor.stairsUp);
    pieces.push({
      id: 'stairs',
      position: [x + 0.5, baseHeight, y + 1 - run.length / 2 - depth],
      scale: [1 / sourceWidth, (wallHeight + slabHeight) / sourceHeight, run.length / sourceDepth],
    });
  }

  return pieces.map((piece) => ({ ...piece, floor: index }));
}

/** A deck over the top storey, walled by a parapet with a stone coping. */
function flatRoof(building: Building, kit: ArchitectureKit, wallTop: number): ShellPiece[] {
  const { width, depth } = building;
  const { roof: look, pieces: finish, facade, shadows } = kit.appearance;
  const size = (id: string) => kit.geometry.find((piece) => piece.id === id)!.sizeTiles;
  const [slabWidth, slabHeight, slabDepth] = size('floor_slab');
  const [wallWidth, wallHeight, wallThickness] = size('exterior_wall');
  const wallMaterial = finish.wall || kit.geometry.find(({ id }) => id === 'exterior_wall')!.material;
  const pixelY = 1 / kit.pixelsPerTile;
  const exterior = exteriorFootprint(building);
  const pixelX = width / (exterior.width * kit.pixelsPerTile);
  const pixelZ = depth / (exterior.depth * kit.pixelsPerTile);
  const courts = building.courtyards ?? [];
  const pieces: ShellPiece[] = [];
  const deck = (left: number, right: number, north: number, south: number) => {
    if (right <= left) return;
    pieces.push({
      id: 'floor_slab', material: wallMaterial, roof: true,
      position: [(left + right) / 2, wallTop, (north + south) / 2 - depth],
      scale: [(right - left) / slabWidth, 1, (south - north) / slabDepth],
    });
  };
  const rows = [...new Set([0, depth, ...courts.flatMap((court) => [court.y, court.y + court.depth])])]
    .sort((a, b) => a - b);
  for (let row = 0; row < rows.length - 1; row++) {
    const north = rows[row];
    const south = rows[row + 1];
    let left = 0;
    for (const court of courts.filter((entry) => north >= entry.y && north < entry.y + entry.depth)
      .sort((a, b) => a.x - b.x)) {
      deck(left, court.x, north, south);
      left = court.x + court.width;
    }
    deck(left, width, north, south);
  }
  // Roof rules stand props on the deck, measured in art pixels from the inside of the front parapet.
  // Props keep a little floor clear of the parapets, including those around courtyards.
  const { adornments } = kit.appearance;
  if (adornments.rules.some(({ walls }) => walls.includes('roof'))) {
    const clear = ROOF_PROP_CLEARANCE;
    const rim = wallThickness;
    const { decorations } = layoutWallAdornments({
      key: `${building.id}/roof`, side: 'roof', sprites: kit.sprites, reverse: false,
      openings: courts.map((court) => ({
        left: (court.x - rim) / pixelX - clear, right: (court.x + court.width + rim) / pixelX + clear,
        bottom: (depth - court.y - court.depth - rim) / pixelZ - clear, top: (depth - court.y + rim) / pixelZ + clear,
      })),
      adornments: { ...adornments, weathering: { ...adornments.weathering, strength: 0 } },
      bounds: {
        left: wallThickness / pixelX + clear, right: (width - wallThickness) / pixelX - clear,
        bottom: wallThickness / pixelZ + clear, top: (depth - wallThickness) / pixelZ - clear,
      },
    });
    for (const { art, box } of decorations) {
      const x = (box.left + art.anchorPixels[0]) * pixelX;
      const z = (box.bottom + box.top) / 2 * pixelZ;
      pieces.push({
        id: art.id,
        position: [x, wallTop + slabHeight, -z],
        sprite: true,
        castShadow: true,
        roof: true,
        exteriorOnly: true,
      });
      // The sun stands behind the house, so each prop's shadow falls forward from its base, darkest at the base.
      if (shadows.contactOpacity) {
        const reach = art.pixels[0] / 4 * pixelZ;
        pieces.push({
          id: 'contact_shadow',
          position: [(box.left + box.right) / 2 * pixelX, wallTop + slabHeight + 0.003, reach / 2 - z],
          contactShadow: [(box.right - box.left) * pixelX, reach],
          flat: true,
          roof: true,
          exteriorOnly: true,
        });
      }
    }
  }
  // Box spans in footprint coordinates: x from the west wall, z from the south wall going north.
  const ring = (material: string, bottom: number, height: number, front: number) => {
    const t = wallThickness;
    const boxes: [number, number, number, number][] = [
      [0, width, -front, t],
      [0, width, depth - t, depth],
      [0, t, t, depth - t],
      [width - t, width, t, depth - t],
    ];
    for (const [left, right, near, far] of boxes)
      pieces.push({
        id: 'exterior_wall',
        material,
        roof: true,
        position: [(left + right) / 2, bottom, -(near + far) / 2],
        scale: [(right - left) / wallWidth, height / wallHeight, (far - near) / wallThickness],
      });
  };
  // A box in footprint coordinates, with z measured north from the front face.
  const block = (material: string, x0: number, x1: number, z0: number, z1: number, y: number, h: number) =>
    pieces.push({
      id: 'exterior_wall',
      material,
      roof: true,
      position: [(x0 + x1) / 2, y, -(z0 + z1) / 2],
      scale: [(x1 - x0) / wallWidth, h / wallHeight, (z1 - z0) / wallThickness],
    });
  if (look.parapetHeight) ring(wallMaterial, wallTop, look.parapetHeight, 0);
  const trim = finish.trim || finish.foundation;
  const coping = look.copingPixels * pixelY;
  const capped = coping && kit.materials.some(({ id }) => id === trim);
  for (const court of courts) {
    const left = court.x;
    const right = left + court.width;
    const far = depth - court.y;
    const near = far - court.depth;
    const t = wallThickness;
    const edges: [number, number, number, number][] = [
      [left - t, right + t, near - t, near], [left - t, right + t, far, far + t],
      [left - t, left, near, far], [right, right + t, near, far],
    ];
    for (const [a, b, c, d] of edges) {
      if (look.parapetHeight) block(wallMaterial, a, b, c, d, wallTop, look.parapetHeight);
      if (capped) block(trim, a, b, c, d, wallTop + look.parapetHeight, coping);
    }
  }
  const merlon = look.merlonPixels && look.merlonHeightPixels;
  if (merlon) {
    // Merlons stand on the coping along every side, each with its own coping cap.
    const bottom = wallTop + look.parapetHeight + (capped ? coping : 0);
    const height = look.merlonHeightPixels * pixelY;
    const t = wallThickness;
    const along = (length: number, pixel: number) => {
      const size = look.merlonPixels * pixel;
      const gap = look.merlonGapPixels * pixel;
      const count = Math.max(1, Math.floor((length + gap) / (size + gap)));
      const start = (length - count * size - (count - 1) * gap) / 2;
      return Array.from({ length: count }, (_, i) => start + i * (size + gap)).map((from) => [from, from + size]);
    };
    const merlonAt = (x0: number, x1: number, z0: number, z1: number) => {
      block(wallMaterial, x0, x1, z0, z1, bottom, height);
      if (capped) block(trim, x0, x1, z0, z1, bottom + height, coping);
    };
    for (const [a, b] of along(width, pixelX)) {
      merlonAt(a, b, 0, t);
      merlonAt(a, b, depth - t, depth);
    }
    for (const [a, b] of along(depth - 2 * t, pixelZ)) {
      merlonAt(0, t, t + a, t + b);
      merlonAt(width - t, width, t + a, t + b);
    }
  }
  const frieze = Math.min(facade.friezePixels * pixelY, look.parapetHeight);
  if (frieze && kit.materials.some(({ id }) => id === finish.frieze)) {
    const top = wallTop + look.parapetHeight;
    block(finish.frieze, 0, width, -facade.trimProjection, wallThickness, top - frieze, frieze);
  }
  if (capped) {
    const top = wallTop + look.parapetHeight;
    // The coping overhangs the front face and shades the parapet below it.
    ring(trim, top, coping, facade.trimProjection);
    const shade = shadows.beamPixels * pixelY;
    if (shade && shadows.contactOpacity)
      pieces.push({
        id: 'contact_shadow',
        position: [width / 2, top - shade / 2, 0.004],
        contactShadow: [width, shade],
        roof: true,
        exteriorOnly: true,
      });
  }
  return pieces;
}

function assembleWing(building: Building, kit: ArchitectureKit): ShellPiece[] {
  const { width, depth, wing } = building;
  const { offset, span, projection } = wing!;
  const { pieces: finish, facade, roof, shadows } = kit.appearance;
  const wall = kit.geometry.find(({ id }) => id === 'exterior_wall')!;
  const slab = kit.geometry.find(({ id }) => id === 'floor_slab')!;
  const shed = kit.geometry.find(({ id }) => id === 'shed_roof')!;
  const [wallWidth, wallHeight, thickness] = wall.sizeTiles;
  const [slabWidth, slabHeight, slabDepth] = slab.sizeTiles;
  const [roofWidth, roofHeight, roofDepth] = shed.sizeTiles;
  const wallMaterial = finish.wall || wall.material;
  const x = width + projection / 2;
  const far = width + projection;
  const north = offset - depth;
  const south = north + span;
  const z = (north + south) / 2;
  const compact = compactWing(building)!;
  const pixel = 1 / kit.pixelsPerTile;
  const pixelX = pixel * projection / compact.width;
  const pixelZ = pixel * span / compact.depth;
  const roofScale = wallHeight * wingRoofFraction(roof.pitch) / roofHeight;
  const roofBottom = wallHeight - roofHeight * roofScale - pixel;
  // The stock shed is 1.1 tiles of rise with a 0.3-tile fascia.
  const roofRise = 1.1 * roofScale;
  const slope = -roofRise / (projection + roof.overhang);
  const topAt = (at: number) => roofBottom + roofRise + slope * (at - width);
  const eave = topAt(far);
  const plinth = finish.foundation ? Math.min(facade.plinthHeight, eave) : 0;
  const post = finish.frame ? facade.postPixels * pixelX : 0;
  const shell: ShellPiece[] = [
    { id: slab.id, material: wing!.floor, edgeMaterial: finish.foundation || wallMaterial,
      position: [x, -slabHeight, z], scale: [projection / slabWidth, 1, span / slabDepth] },
    { id: wall.id, material: wallMaterial, turn: 1,
      position: [width + projection - thickness / 2, 0, z],
      scale: [(span - 2 * thickness) / wallWidth, eave / wallHeight, 1] },
    { id: shed.id, material: building.roof.material || finish.roofMaterial || shed.material,
      edgeMaterial: finish.roofEdgeMaterial || undefined, roofVergeSlope: slope, turn: 2, roof: true,
      position: [x + roof.overhang / 2, roofBottom, z],
      scale: [(projection + roof.overhang) / roofWidth, roofScale, (span + 2 * roof.overhang) / roofDepth] },
  ];
  const trim = (material: string, at: number, y: number, face: number,
    length: number, height: number, projection: number, turn = 0, sill?: true) => {
    if (!height || !length || !projection) return;
    shell.push({
      id: wall.id, material, position: [at, y, face], turn,
      scale: [length / wallWidth, height / wallHeight, projection / thickness], exteriorOnly: true,
      sill,
    });
  };
  if (plinth) {
    const edge = facade.trimProjection + facade.plinthDepthPixels * pixelX;
    trim(finish.foundation, far + edge / 2, 0, z, span, plinth, edge, 1);
  }
  const windows = wingWindows(building);
  for (const side of [north, south]) {
    const outward = side === north ? -1 : 1;
    const panel = (left: number, right: number, bottom: number, top?: number) =>
      right > left &&
      shell.push({ id: wall.id, material: wallMaterial,
        position: [(left + right) / 2, bottom, side - outward * thickness / 2],
        wingWall: [right - left, (top ?? topAt(left)) - bottom, (top ?? topAt(right)) - bottom, thickness] });
    const ledge = facade.trimProjection + facade.plinthDepthPixels * pixelZ;
    if (plinth) trim(finish.foundation, x + ledge / 2, 0, side + outward * ledge / 2,
      projection + ledge, plinth, ledge);
    const beamDepth = pixelZ + facade.trimProjection;
    if (post) trim(finish.frame, far - post / 2, plinth, side + outward * beamDepth / 2,
      post, eave - plinth, beamDepth);
    const shade = Math.min(shadows.gablePixels * pixel, eave);
    if (shade && shadows.contactOpacity) shell.push({
      id: 'contact_shadow', contactShadow: [projection, shade], shadowSlope: slope * outward,
      turn: outward < 0 ? 2 : 0,
      position: [x, topAt(x) - shade / 2, side + outward * 0.004],
      exteriorOnly: true,
    });
    if (side !== south) {
      panel(width, far, 0);
      continue;
    }
    let cursor = width;
    for (const opening of windows) {
      const window = windowArt(kit, opening.size)!;
      const center = opening.x + 0.5;
      const openingWidth = (window.pixels[0] - 2) * pixelX;
      const openingHeight = (window.pixels[1] - 1) * pixel;
      const left = center - openingWidth / 2;
      const right = center + openingWidth / 2;
      const openingTop = topAt(right);
      const bottom = (openingTop + plinth - openingHeight) / 2;
      const top = bottom + openingHeight;
      panel(cursor, left, 0);
      cursor = right;
      panel(left, right, 0, bottom);
      panel(left, right, top);
      const sillHeight = facade.sillHeightPixels * pixel;
      const sillDepth = facade.trimProjection + facade.sillDepthPixels * pixelZ;
      const sillWidth = openingWidth + facade.sillOverhangPixels * pixelX;
      if (finish.trim || finish.foundation)
        trim(finish.trim || finish.foundation, center, bottom - sillHeight, side + sillDepth / 2, sillWidth, sillHeight, sillDepth, 0, true);
      const sillShade = shadows.sillPixels * pixel;
      if (sillShade && shadows.contactOpacity) shell.push({
        id: 'contact_shadow', contactShadow: [sillWidth, sillShade],
        position: [center, bottom - sillHeight - sillShade / 2, side + 0.004], exteriorOnly: true,
      });
      const [anchorX, anchorY] = window.anchorPixels;
      shell.push({
        id: window.id, sprite: true, exteriorOnly: true,
        position: [
          center + (anchorX - window.pixels[0] / 2) * pixelX,
          bottom + (window.pixels[1] - anchorY - 2) * pixel,
          side - pixelZ / 2,
        ],
    });
    }
    panel(cursor, far, 0);
  }
  return shell.map((piece) => ({ ...piece, floor: 0, wing: true }));
}

function assembleTower(building: Building, kit: ArchitectureKit, naveWallTop: number): ShellPiece[] {
  const { width, depth, levels, roofMaterial, roofPitch } = building.tower!;
  const left = towerStart(building)!;
  const center = left + width / 2;
  const doorway = southEntrance(building)!;
  const { facade, pieces: finish, roof, shadows } = kit.appearance;
  const wall = kit.geometry.find(({ id }) => id === 'exterior_wall')!;
  const hip = kit.geometry.find(({ id }) => id === 'hip_roof')!;
  const [wallWidth, wallHeight, thickness] = wall.sizeTiles;
  const slabHeight = kit.geometry.find(({ id }) => id === 'floor_slab')!.sizeTiles[1];
  const [roofWidth, , roofDepth] = hip.sizeTiles;
  const material = finish.wall || wall.material;
  const { width: exteriorWidth, depth: exteriorDepth } = exteriorFootprint({ width, depth });
  const court = {
    ...building, width, depth, wing: undefined, tower: undefined, courtyards: undefined,
    floors: [{
      innerWalls: [],
      rooms: [{ ...building.floors[0].rooms[0], at: { x: 1, y: 1 } }],
      openings: [{ ...doorway, x: doorway.x - left, y: depth - 1 }],
    }],
  };
  const shell: ShellPiece[] = assembleFloor(court, 0, kit, true).map((piece) =>
    ({ ...piece, tower: true, position: [piece.position[0] + left, piece.position[1], piece.position[2] + depth] }));

  // The tower uses the entrance bay at ground level and rises past the nave.
  const belfryBase = naveWallTop + slabHeight + (levels - 1) * (wallHeight + slabHeight);
  const top = belfryBase + wallHeight;
  const cornice = facade.beamHeight;
  const trim = finish.trim || finish.foundation;
  for (const edge of [
    { length: width, center: [center, thickness / 2], turn: 2 },
    { length: width, center: [center, depth - thickness / 2], turn: 0 },
    { length: depth - 2 * thickness, center: [left + thickness / 2, depth / 2], turn: -1 },
    { length: depth - 2 * thickness, center: [left + width - thickness / 2, depth / 2], turn: 1 },
  ]) {
    const sideways = Math.abs(edge.turn) === 1;
    const panel = (from: number, to: number, bottom: number, height: number, finish: string, thick = thickness) => {
      if (height <= 0) return;
      const offset = (from + to) / 2;
      shell.push({
        id: wall.id, material: finish, turn: edge.turn, tower: true, roof: true,
        position: [edge.center[0] + (sideways ? 0 : offset), bottom, edge.center[1] + (sideways ? offset : 0)],
        scale: [(to - from) / wallWidth, height / wallHeight, thick / thickness],
      });
    };
    const outer = edge.length / 2;
    const inner = outer / 2;
    panel(-outer, outer, wallHeight, belfryBase - wallHeight, material);
    panel(-outer, -inner, belfryBase, wallHeight, material);
    panel(inner, outer, belfryBase, wallHeight, material);
    panel(-inner, inner, belfryBase, wallHeight / 4, material);
    panel(-inner, inner, top - wallHeight / 4, wallHeight / 4, material);
    if (finish.frame) {
      const bottom = belfryBase + wallHeight / 4;
      const height = wallHeight / 2;
      const inward = edge.turn === 2 || edge.turn === -1 ? 1 : -1;
      // Recess the dark backing behind the louvers so the opening has a readable jamb.
      shell.push({
        id: wall.id, material: finish.frame, tint: shadows.contactColor, turn: edge.turn, tower: true, roof: true,
        position: [edge.center[0] + (sideways ? inward * thickness / 2 : 0), bottom,
          edge.center[1] + (sideways ? 0 : inward * thickness / 2)],
        scale: [(2 * inner) / wallWidth, height / wallHeight, 1 / kit.pixelsPerTile / thickness],
      });
      const slatHeight = Math.min(facade.beamHeight / 2, height / 6);
      for (const fraction of [0.25, 0.5, 0.75])
        panel(-inner, inner, bottom + height * fraction - slatHeight / 2, slatHeight, finish.frame, thickness / 2);
    }
    if (trim && cornice) {
      panel(-outer, outer, belfryBase - cornice, cornice, trim, thickness + facade.trimProjection * 2);
      panel(-outer, outer, top - cornice, cornice, trim, thickness + facade.trimProjection * 2);
    }
  }
  shell.push({
    id: hip.id, material: roofMaterial || building.roof.material || finish.roofMaterial || hip.material,
    edgeMaterial: finish.roofEdgeMaterial || undefined,
    position: [center, top, depth / 2],
    scale: [(width + 2 * roof.overhang) / roofWidth,
      Math.min(1, Math.min(exteriorWidth, exteriorDepth) / 3) * (roofPitch ?? roof.pitch),
      (depth + 2 * roof.overhang) / roofDepth],
    tower: true, roof: true,
  });
  return shell;
}

/** Builds editor geometry from the floor plans. Drafts can show an upper floor before a stair is placed. */
export function assembleArchitectureShell(building: Building, kit: ArchitectureKit): ShellPiece[] {
  const problems = [
    ...architecturePlanProblems(building, kit),
    ...stairPlanIssues(building, false).map(({ message }) => message),
  ];
  if (problems.length) throw new Error(problems.join(' '));
  const { width, depth } = building;
  const { roof: look, pieces: finish, facade } = kit.appearance;
  const [, wallHeight] = kit.geometry.find(({ id }) => id === 'exterior_wall')!.sizeTiles;
  const [, slabHeight] = kit.geometry.find(({ id }) => id === 'floor_slab')!.sizeTiles;
  const wallTop = building.floors.reduce((top, floor) => top + (floor.height ?? wallHeight) + slabHeight, -slabHeight);
  const pieces = building.floors.flatMap((_, index) => assembleFloor(building, index, kit));
  if (building.massing) return [...pieces.map((piece) => ({ ...piece, interiorOnly: true as const })),
    ...assembleExterior(building, kit)];
  if (building.wing) pieces.push(...assembleWing(building, kit));
  if (building.tower) pieces.push(...assembleTower(building, kit, wallTop));
  if (building.roof.kind === 'flat') return [...pieces, ...flatRoof(building, kit, wallTop)];
  const [roofSpan, roofHeight, roofLength] = kit.geometry.find(
    ({ id }) => id === 'gable_roof',
  )!.sizeTiles;
  const sideGable = building.roof.kind === 'side-gable';
  const span = sideGable ? depth : width;
  const length = sideGable ? width : depth;
  const overhang = 2 * look.overhang;
  const across = (span + overhang) / roofSpan;
  const exterior = exteriorFootprint(building);
  const exteriorSpan = sideGable ? exterior.depth : exterior.width;
  const pitchScale = Math.min(1, (across * exteriorSpan) / span) * look.pitch;
  // Lower the roof so its underside meets the wall at the start of the overhang.
  const ridge = roofHeight * look.ridgeRiseRatio * pitchScale;
  const eaveAtWall = ridge * (overhang / (span + overhang));
  const roofBase = wallTop - eaveAtWall;
  const frontOverhang = building.tower ? 0 : look.overhang;
  const along = length + look.overhang + frontOverhang;
  const roofCenterZ = -depth / 2 + (frontOverhang - look.overhang) / 2;
  const roofMaterial = building.roof.material ?? (finish.roofMaterial || undefined);
  const turn = sideGable ? 1 : undefined;
  pieces.push({
    id: 'gable_roof',
    material: roofMaterial,
    roof: true,
    position: [width / 2, roofBase, roofCenterZ],
    scale: [across, pitchScale, along / roofLength],
    turn,
  });
  const cap = kit.geometry.find(({ id }) => id === finish.ridge);
  const capScale = sideGable ? look.sideRidgeSize : look.frontRidgeSize;
  if (cap && capScale) {
    // Seat a narrow row of ridge tiles into the roof so it separates the slopes.
    const [, capHeight, capLength] = cap.sizeTiles;
    pieces.push({
      id: cap.id,
      material: finish.ridgeMaterial || roofMaterial,
      roof: true,
      ridge: true,
      position: [width / 2, roofBase + roofHeight * pitchScale - capHeight * capScale / 2, roofCenterZ],
      // A fixed width, so wide houses keep a narrow ridge instead of a flat band of slate.
      scale: [capScale, capScale, along / capLength],
      turn,
    });
  }
  if (sideGable) {
    const trim = kit.geometry.find(({ id }) => id === finish.eave);
    if (trim && look.eavePixels && overhang) {
      const [trimWidth, trimHeight, trimLength] = trim.sizeTiles;
      const band = look.eavePixels / kit.pixelsPerTile;
      for (const z of [0, -depth])
        pieces.push({
          id: trim.id,
          position: [width / 2, wallTop - band, z],
          scale: [overhang / trimWidth, band / trimHeight, along / trimLength],
          roof: true,
          turn,
        });
    }
  }
  // The fixed gable wall includes a full solid wall below it. Fill only the space between
  // the wall bays and the roof so it cannot cover the entrance.
  const gableMaterial = !sideGable && kit.materials.some(({ id }) => id === finish.gableFill)
    ? finish.gableFill
    : finish.wall || kit.geometry.find(({ id }) => id === 'exterior_wall')!.material;
  for (const edge of ridge ? [0.001, length - 0.001] : [])
    pieces.push({
      id: 'exterior_wall',
      roof: true,
      material: gableMaterial,
      position: sideGable ? [edge, wallTop, -depth / 2] : [width / 2, wallTop, -edge],
      gable: [span, ridge - eaveAtWall],
      turn,
    });
  if (!sideGable) {
    const beam = kit.geometry.find(({ id }) => id === finish.rake);
    if (beam && look.rakePixels && look.rakeDepth) {
      const [beamLength, beamHeight, beamDepth] = beam.sizeTiles;
      const run = (span + overhang) / 2;
      const pitch = Math.atan2(ridge, run);
      const boardHeight = look.rakePixels / kit.pixelsPerTile;
      const boardDepth = look.rakeDepth;
      // Each rake board laps onto the slate at the verge. Its lower edge shades the gable.
      const frontEdge = building.tower ? 0 : look.overhang + look.rakeProjection;
      const ends = look.rearRake ? [frontEdge, -depth - frontEdge] : [frontEdge];
      for (const z of ends)
        for (const side of [-1, 1])
          pieces.push({
            id: beam.id,
            position: [width / 2 + side * run / 2, roofBase + ridge / 2 - boardHeight * 0.6, z],
            roll: -side * pitch,
            scale: [
              Math.hypot(run, ridge) / beamLength,
              boardHeight / beamHeight,
              boardDepth / beamDepth,
            ],
            roof: true,
          });
    }
    const vent = kit.sprites.find(({ id, placement }) => id === finish.vent && placement === 'wall');
    const gableRise = ridge - eaveAtWall;
    if (vent && vent.pixels[1] / kit.pixelsPerTile < gableRise)
      pieces.push({
        id: vent.id,
        position: [width / 2, wallTop + (gableRise - vent.pixels[1] / kit.pixelsPerTile) / 3, 0.002],
        sprite: true,
        tint: facade.ventTint,
        exteriorOnly: true,
      });
  }
  return pieces;
}
