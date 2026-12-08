import { z } from 'zod';
import type { Building, BuildingOpening, WindowSize } from '../../types/building';
import { buildGrid, footprintEdges, footprintHeight, isFloor, isOpenAir, isWall, wallDirections, type Grid } from './grid';
import { courtyardProblem, courtyardWalls, courtyardWallTurn, floorName, floorPlan, type FloorPlan } from './plan';
import { findRegions, roomsByRegion } from './rooms';
import { stairFlight, stairPlanIssues } from './stairs';
import { initialKitAppearance, type KitAppearance } from './kitAppearance';
import type { WallTint } from './wallAdornments';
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
  /** Coordinates in glTF axes, with the ground origin at the south-west footprint corner. */
  position: [number, number, number];
  turn?: number;
  /** Rotation in the plane of the façade, in radians. */
  roll?: number;
  scale?: [number, number, number];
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
    const issue = courtyardProblem(building, court);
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

/**
 * One floor of the full-size interior: its slabs, walls cut by the openings, and stairs. With `cutHeight`, as the
 * game camera sees a room, only the walls along the north of a room stand full height; the others are cut down to it.
 */
function assembleFloor(building: Building, index: number, kit: ArchitectureKit, cutHeight?: number): ShellPiece[] {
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
  const cut = (full: boolean, top: number) => (full || cutHeight === undefined ? top : Math.min(top, cutHeight));
  const baseHeight = building.floors.slice(0, index)
    .reduce((height, level) => height + (level.height ?? stockWallHeight) + slabHeight, 0);
  const lowerStairs = building.floors[index - 1]?.stairsUp;
  const shaft = lowerStairs ? stairFlight(lowerStairs).run : [];
  const pieces: ShellPiece[] = [];
  const { pieces: finish } = kit.appearance;
  const stone = kit.materials.some(({ id }) => id === finish.foundation);
  const wallMaterial = finish.wall || kit.geometry.find(({ id }) => id === 'exterior_wall')!.material;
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
      // A wall cell with floor south of it is part of that room's north wall.
      wall('interior_wall', turn, (near + far) / 2, from, to, far - near, openings, 0,
        cut(isFloor(grid, x, y + 1), wallHeight));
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
