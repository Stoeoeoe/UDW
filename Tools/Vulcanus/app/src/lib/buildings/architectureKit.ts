import { z } from 'zod';
import type { Building, BuildingOpening, WindowSize } from '../../types/building';
import { buildGrid, isFloor, isWall, type Grid } from './grid';
import { floorName, floorPlan } from './plan';
import { findRegions, roomsByRegion } from './rooms';
import { stairFlight, stairPlanIssues } from './stairs';
import { exteriorFootprint } from './mapPlacement';
import { initialKitAppearance, type KitAppearance } from './kitAppearance';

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
  material?: string;
  /** Material for the vertical side faces, such as the outside edge of a floor slab. */
  edgeMaterial?: string;
  /** Coordinates in glTF axes, with the ground origin at the south-west footprint corner. */
  position: [number, number, number];
  turn?: number;
  /** Rotation in the plane of the façade, in radians. */
  roll?: number;
  scale?: [number, number, number];
  /** A fitted gable cap above the stock wall bays, expressed as base width and ridge rise. */
  gable?: [number, number];
  sprite?: true;
  /**
   * Material that fills the transparent top corners of this sprite at the wall face, so
   * recessed arched art reads as an arched opening.
   */
  shoulders?: string;
  tint?: string;
  /** Width and height of a localized ambient shadow on the front wall. */
  contactShadow?: [number, number];
  /** Lays the contact shadow on a horizontal surface, darkest towards the wall. */
  flat?: true;
  exteriorOnly?: true;
  roof?: true;
  ridge?: true;
  floor?: number;
}

const shellIds = ['floor_slab', 'exterior_wall', 'gable_roof'] as const;
const windowSizes: Record<WindowSize, { width: number; bottom: number; top: number }> = {
  small: { width: 0.5, bottom: 1.45, top: 2.05 },
  medium: { width: 0.85, bottom: 1.15, top: 2.15 },
  large: { width: 1.2, bottom: 0.85, top: 2.3 },
};

function exteriorSide(grid: Grid, { x, y }: BuildingOpening) {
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
  const errors = shellIds
    .filter((id) => !kit.geometry.some((piece) => piece.id === id))
    .map((id) => `The kit is missing ${id}.`);
  if (!building.floors.length) return [...errors, 'The 3D house needs a floor.'];
  if (building.roof.kind === 'cross-gable')
    errors.push('Choose a front gable or a side gable for the 3D house.');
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
  building.floors.forEach((_, index) => {
    const prefix = building.floors.length > 1 ? `${floorName(index)}: ` : '';
    for (const problem of architectureFloorProblems(building, index, wallHeight))
      errors.push(prefix + problem);
  });
  return errors;
}

function architectureFloorProblems(
  building: Building,
  index: number,
  wallHeight: number | undefined,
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
    if (
      !isWall(grid, x, y) ||
      ((x === 0 || x === grid.width - 1) && (y === 0 || y === grid.depth - 1))
    )
      errors.push(`Opening ${opening.id} needs a wall cell away from corners.`);
    else if (!side && (opening.kind !== 'door' || interiorDoorTurn(grid, x, y) === undefined))
      errors.push(
        `Opening ${opening.id} needs a straight wall between two rooms for a door or an exterior wall for a window.`,
      );
    if (wallHeight !== undefined && openingSpan(opening, 0).top >= wallHeight)
      errors.push(`Opening ${opening.id} is too tall for the kit walls.`);
  }
  for (const side of ['north', 'south', 'east', 'west'] as const) {
    const openings = exteriorOpenings(grid, plan.openings, side);
    for (let index = 1; index < openings.length; index++)
      if (openings[index].start < openings[index - 1].end)
        errors.push(
          `Openings ${openings[index - 1].id} and ${openings[index].id} overlap on the ${side} wall.`,
        );
  }
  return errors;
}

function assembleFloor(building: Building, index: number, kit: ArchitectureKit): ShellPiece[] {
  const { width, depth } = building;
  const floor = floorPlan(building, index);
  const grid = buildGrid(floor);
  const regions = findRegions(grid);
  const { roomsIn } = roomsByRegion(floor, regions);
  const size = (id: string) => kit.geometry.find((piece) => piece.id === id)!.sizeTiles;
  const [slabWidth, slabHeight, slabDepth] = size('floor_slab');
  const [, wallHeight, wallThickness] = size('exterior_wall');
  const halfWall = wallThickness / 2;
  const baseHeight = index * (wallHeight + slabHeight);
  const lowerStairs = building.floors[index - 1]?.stairsUp;
  const shaft = lowerStairs ? stairFlight(lowerStairs).run : [];
  const pieces: ShellPiece[] = [];
  const [wallWidth] = size('exterior_wall');
  const frontGable = building.roof.kind === 'front-gable';
  const { facade, pieces: finish, shadows } = kit.appearance;
  const trimOffset = frontGable ? facade.trimProjection : 0;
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
  const front = floor.openings
    .filter((opening) => exteriorSide(grid, opening) === 'south')
    .flatMap((opening) => {
      const picture =
        opening.kind === 'door'
          ? finish.door
          : opening.size === 'small'
            ? finish.smallWindow
            : opening.size === 'large'
              ? finish.largeWindow || finish.window
              : finish.window;
      const art = kit.sprites.find(({ id, placement }) => id === picture && placement === 'wall');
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
  if (!shaft.length && floor.rooms.every((room) => room.floor === baseFloor))
    slab(0, 0, width, depth, baseFloor);
  else {
    for (const [y, row] of regions.regionAt.entries()) {
      const materialAt = (x: number) =>
        shaft.some((cell) => cell.x === x && cell.y === y)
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
      panel(cursor, opening.start, 0, wallHeight);
      panel(opening.start, opening.end, 0, opening.bottom);
      panel(opening.start, opening.end, opening.top, wallHeight);
      cursor = opening.end;
    }
    panel(cursor, end, 0, wallHeight);
  };
  for (const side of ['north', 'south', 'west', 'east'] as const) {
    const turn = side === 'west' || side === 'east' ? 1 : 0;
    const across =
      side === 'north' || side === 'west' ? halfWall : (turn ? width : depth) - halfWall;
    wall(
      'exterior_wall',
      turn,
      across,
      turn ? wallThickness : 0,
      turn ? depth - wallThickness : width,
      wallThickness,
      exteriorOpenings(grid, floor.openings, side)
        .map((span) => front.find((entry) => entry.span.id === span.id)?.span ?? span)
        .sort((a, b) => a.start - b.start),
    );
  }

  const detailBlock = (
    material: string, x: number, y: number, z: number,
    blockWidth: number, blockHeight: number, blockDepth: number,
  ) =>
    pieces.push({
      id: 'exterior_wall',
      material,
      position: [x, baseHeight + y, z],
      scale: [blockWidth / wallWidth, blockHeight / wallHeight, blockDepth / wallThickness],
      exteriorOnly: true,
    });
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
  const plinth = frontGable && index === 0 && stone ? facade.plinthHeight : 0;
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
    if (frontGable && stone) {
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
            sill, sillHeight + 0.002, sillFront + recess);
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
    const framed = opening.kind === 'door' && frontGable && stone && facade.jambWidthPixels;
    pieces.push({
      id: art.id,
      position: [center, baseHeight + bottom - pixelY + recessRise, 0.003],
      sprite: true,
      shoulders: framed ? trim : wallMaterial,
      exteriorOnly: true,
    });
  }
  if (frontGable) {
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
    if (kit.materials.some(({ id }) => id === finish.frame)) {
      const beam = Math.min(facade.beamHeight, wallHeight);
      const post = Math.min(facade.postPixels * pixelX, width / 2);
      if (beam) {
        band(finish.frame, 0, width, wallHeight - beam, beam);
        shadeBelow(width / 2, wallHeight - beam, width, shadows.beamPixels * pixelY);
      }
      const postHeight = wallHeight - beam - plinth;
      if (post && postHeight > 0) {
        band(finish.frame, 0, post, plinth, postHeight);
        band(finish.frame, width - post, width, plinth, postHeight);
        shadeBeside(post, 1, plinth, wallHeight - beam, sideShadow);
        shadeBeside(width - post, -1, plinth, wallHeight - beam, sideShadow);
      }
    }
  }

  const interiorDoors = new Map(
    floor.openings
      .filter((opening) => opening.kind === 'door' && !exteriorSide(grid, opening))
      .map((opening) => [`${opening.x},${opening.y}`, opening]),
  );
  for (let y = 1; y < depth - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      if (!isWall(grid, x, y)) continue;
      const door = interiorDoors.get(`${x},${y}`);
      const turn = door ? interiorDoorTurn(grid, x, y)! : 0;
      // Edge cells extend to meet the thinner exterior walls.
      const left = x === 1 ? wallThickness : x;
      const right = x === width - 2 ? width - wallThickness : x + 1;
      const top = y === 1 ? wallThickness : y;
      const bottom = y === depth - 2 ? depth - wallThickness : y + 1;
      const from = turn ? top : left;
      const to = turn ? bottom : right;
      const near = turn ? left : top;
      const far = turn ? right : bottom;
      const openings = door ? [openingSpan(door, (turn ? y : x) + 0.5, true)] : [];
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
  const [roofSpan, roofHeight, roofLength] = kit.geometry.find(
    ({ id }) => id === 'gable_roof',
  )!.sizeTiles;
  const wallTop = (wallHeight + slabHeight) * (building.floors.length - 1) + wallHeight;
  const pieces = building.floors.flatMap((_, index) => assembleFloor(building, index, kit));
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
  const along = length + overhang;
  const roofMaterial = building.roof.material ?? (finish.roofMaterial || undefined);
  const turn = sideGable ? 1 : undefined;
  pieces.push({
    id: 'gable_roof',
    material: roofMaterial,
    roof: true,
    position: [width / 2, roofBase, -depth / 2],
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
      position: [width / 2, roofBase + roofHeight * pitchScale - capHeight * capScale / 2, -depth / 2],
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
      const frontEdge = look.overhang + look.rakeProjection;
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
