import { describe, expect, it } from 'vitest';
import manifest from '../../../../../../Assets/Vulcan/0204project/assets/kits/mediterranean/manifest.json';
import courtyardHouse from '../../../../../../Assets/Vulcan/0204project/Architecture/Middle Eastern/courtyard-house.building.json';
import chapel from '../../../../../../Assets/Vulcan/0204project/Architecture/Mediterranean/chapel.building.json';
import kitDocument from '../../../../../../Assets/Vulcan/0204project/Architecture/Mediterranean/mediterranean.kit.json';
import desertHouse from '../../../../../../Assets/Vulcan/0204project/Architecture/Middle Eastern/middle_eastern.building.json';
import middleEasternKit from '../../../../../../Assets/Vulcan/0204project/Architecture/Middle Eastern/middle-eastern.kit.json';
import type { Building } from '../../types/building';
import {
  architecturePlanProblems,
  assembleArchitectureShell,
  parseArchitectureKit,
} from './architectureKit';
import { footprintCollisionCells, placementOrigin } from './mapPlacement';
import { generateBuildingVariant } from './buildingVariant';
import { floorPlan, withFloor } from './plan';
import { buildGrid, footprintHeight, isFloor, wallDirections } from './grid';
import { findRegions } from './rooms';
import { validateBuildingPlan } from './validate';
import { appearanceProblems, appearanceSchema } from './kitAppearance';
import { farmhouse, twoStoreyFarmhouse } from './farmhouse.fixture';
import { terraceHouse, terraceHouseWing } from './terraceHouse.fixture';
import { libraryMaterials } from './materialLibrary.fixture';

const kit = { ...parseArchitectureKit(kitDocument.source, manifest, libraryMaterials), appearance: appearanceSchema.parse(kitDocument.appearance) };
// The kit runs no beam under its eaves; the tests of beams give it one.
const beamKit = { ...kit, appearance: { ...kit.appearance, members: { ...kit.appearance.members,
  wallBeam: { ...kit.appearance.members.wallBeam, thickness: 4 } } } };

it('builds the cross-shaped chapel with one nave, joined roofs, and a compact entrance', () => {
  const plan = chapel as Building;
  expect(validateBuildingPlan(plan, kit)).toEqual([]);
  const grid = buildGrid(floorPlan(plan, 0));
  const { regionAt } = findRegions(grid);
  expect(isFloor(grid, 1, 8)).toBe(true);
  expect(regionAt[8][1]).toBe(regionAt[8][15]);
  expect(regionAt[8][1]).not.toBe(regionAt[19][8]);
  expect(isFloor(grid, 1, 1)).toBe(false);
  expect(footprintHeight(grid.footprint!, 1, 8, 3.25)).toBe(2.75);
  expect(footprintHeight(grid.footprint!, 8, 8, 3.25)).toBe(3.25);
  const blocked = withFloor(plan, 0, { ...floorPlan(plan, 0), openings: plan.floors[0].openings
    .filter(({ id }) => id !== 'vestibule-passage') });
  expect(validateBuildingPlan(blocked, kit)).toContain('Nave needs a route from the entrance.');
  const shell = assembleArchitectureShell(plan, kit);
  const roof = shell.find(({ id }) => id === 'exterior-roof')!.surface!.vertices;
  const points = roof.filter((_, i) => i % 3 === 0).map((x, i) => [x, roof[3 * i + 1], roof[3 * i + 2]]);
  expect(points.some(([x, h, z]) => x === 0 && h > 3.25 && z < -4)).toBe(true);
  const belfry = plan.massing!.blocks.find(({ id }) => id === 'belfry')!;
  expect(Math.max(...points.map(([, h]) => h))).toBe(belfry.height! + (belfry.roof.kind === 'gable' ? belfry.roof.rise : 0));
  const beamShell = assembleArchitectureShell(plan, beamKit);
  const beam = beamShell.find(({ id }) => id === 'exterior-wall-beam')!;
  expect(beam.material).toBe(kit.appearance.pieces.frame);
  const band = beam.surface!.vertices;
  // A beam runs under the nave's eave and the belfry's.
  const nave = plan.massing!.blocks.find(({ id }) => id === 'nave')!;
  expect(band.filter((_, i) => i % 3 === 1)).toEqual(expect.arrayContaining([nave.height, belfry.height]));
  // Each wall's beam shades the wall below it.
  expect(beamShell.filter(({ contactShadow }) => contactShadow).map(({ turn }) => turn))
    .toEqual(expect.arrayContaining([0, 1, -1, 2]));
  expect(shell.some(({ id }) => id === beam.id)).toBe(false);
  const posts = shell.find(({ id }) => id === 'exterior-wall-posts')!;
  expect(posts.material).toBe(kit.appearance.pieces.cornerPost);
  const vertices = posts.surface!.vertices;
  const postPoints = vertices.filter((_, i) => i % 3 === 0).map((x, i) => [x, vertices[i * 3 + 1], vertices[i * 3 + 2]]);
  const projection = kit.appearance.members.cornerPost.projection / kit.pixelsPerTile;
  expect(postPoints).toContainEqual([4 - projection, 0.5, projection]);
  expect(postPoints.some(([x, y, z]) => x === 2 && y === 0.5 && z === -7)).toBe(true);
  expect(postPoints.some(([x, , z]) => x > 4.25 && x < 6.75 && z > 0)).toBe(false);
  const noPosts = assembleArchitectureShell(plan, { ...kit, appearance: { ...kit.appearance,
    members: { ...kit.appearance.members, cornerPost: { ...kit.appearance.members.cornerPost, thickness: 0 } },
  } });
  expect(noPosts.some(({ id }) => id === posts.id)).toBe(false);
  // Roof faces from the two gables are cut at their actual intersection inside a tile.
  expect(points.some(([x, h, z]) => x > 2 && x < 9 && z > -7 && z < -4 &&
    !Number.isInteger(x) && h > 3.25)).toBe(true);
  expect(shell.find(({ id }) => id === kit.appearance.pieces.door)?.position[0]).toBe(5.5);
  const pointer = { x: 12, y: 8 };
  const origin = placementOrigin(plan, pointer);
  const cells = footprintCollisionCells(plan, { ...origin, id: 'chapel', buildingId: plan.id });
  expect(cells).not.toContainEqual(pointer);
  expect(cells).toContainEqual({ x: 11, y: 8 });
  expect(cells).not.toContainEqual({ x: 10, y: 8 });
  expect(cells).toContainEqual({ x: 7, y: 2 });
  expect(cells).not.toContainEqual({ x: 7, y: 1 });
  const identity = { id: 'base:chapel-variant', name: 'Chapel variant' };
  const ranged: Building = { ...plan, massing: { ...plan.massing!, blocks: plan.massing!.blocks.map((block) =>
    block.id === 'transept' ? { ...block, widthRange: [9, block.width] as [number, number] } : block) } };
  const variant = generateBuildingVariant(ranged, kit, 5, identity);
  expect(variant).toEqual(generateBuildingVariant(ranged, kit, 5, identity));
  expect(variant.massing!.blocks[1].width).not.toBe(plan.massing!.blocks[1].width);
  expect(variant.massing!.entrance).toEqual(plan.massing!.entrance);
  expect(variant.floors).toEqual(plan.floors);
  expect(validateBuildingPlan(variant, kit)).toEqual([]);
});

it('cuts holes through blocks, stacks storeys and opens the entrance on any side', () => {
  const plan = chapel as Building;
  const massing = plan.massing!;
  const withMassing = (changes: Partial<typeof massing>): Building => ({ ...plan, massing: { ...massing, ...changes } });
  const heights = (building: Building, id: string) =>
    assembleArchitectureShell(building, beamKit).find((piece) => piece.id === id)!.surface!.vertices.filter((_, i) => i % 3 === 1);

  const storeyed = withMassing({ blocks: massing.blocks.map((block) =>
    block.id === 'nave' ? { ...block, storeys: 2, height: undefined } : block) });
  expect(validateBuildingPlan(storeyed, kit)).toEqual([]);
  const [, wall] = kit.geometry.find(({ id }) => id === 'exterior_wall')!.sizeTiles;
  const [, slab] = kit.geometry.find(({ id }) => id === 'floor_slab')!.sizeTiles;
  expect(heights(storeyed, 'exterior-wall-beam')).toContain(2 * wall + slab);

  const court = withMassing({ holes: [{ id: 'cloister', x: 4, y: 1, width: 2, depth: 2 }] });
  expect(validateBuildingPlan(court, kit)).toEqual([]);
  const origin = placementOrigin(court, { x: 0, y: 0 });
  const cells = footprintCollisionCells(court, { ...origin, id: 'chapel', buildingId: court.id });
  expect(cells).not.toContainEqual({ x: origin.x + 4, y: origin.y + 1 });
  expect(cells).toContainEqual({ x: origin.x + 3, y: origin.y + 1 });
  const walls = assembleArchitectureShell(court, kit).find(({ id }) => id === 'exterior-wall')!.surface!.vertices;
  const depth = 10;
  expect(walls.some((x, i) => i % 3 === 0 && x === 4 && walls[i + 2] === 2 - depth)).toBe(true);

  const side = withMassing({ entrance: { ...massing.entrance, x: 6, y: 9, side: 'east' } });
  expect(validateBuildingPlan(side, kit)).toEqual([]);
  const door = assembleArchitectureShell(side, kit).find(({ id }) => id === kit.appearance.pieces.door)!;
  expect(door.turn).toBe(wallDirections.find((direction) => direction.side === 'east')!.turn);
});

it('dresses massing openings and keeps entrance details beside the entrance', () => {
  const plan = chapel as Building;
  // A sprite door, whose arch the surround's stone shoulders fill round.
  const spriteKit = { ...kit, appearance: { ...kit.appearance, pieces: { ...kit.appearance.pieces, door: 'door_panelled' } } };
  const shell = assembleArchitectureShell(plan, spriteKit);
  const { pieces, members } = spriteKit.appearance;
  const pixel = 1 / kit.pixelsPerTile;
  const door = shell.filter(({ id, shoulders }) => id === pieces.door && !shoulders);
  expect(door).toHaveLength(1);
  const [doorX, doorBottom] = door[0].position;
  expect(doorX).toBe(5.5);
  // The door stands on a stone step and is framed by a proud surround.
  expect(doorBottom + pixel).toBeGreaterThan(0);
  // Outlined stone is built as one surface per material round each opening.
  const stones = shell.filter(({ id }) => id === 'exterior-opening-stone');
  const along = (piece: (typeof shell)[number], axis: number) => piece.surface!.vertices.filter((_, i) => i % 3 === axis);
  const centre = (piece: (typeof shell)[number]) => (Math.min(...along(piece, 0)) + Math.max(...along(piece, 0))) / 2;
  expect(stones.some((stone) => stone.material === pieces.foundation && centre(stone) === 5.5)).toBe(true);
  // The surround stands on the ground, under the belfry window.
  const surround = stones.filter((stone) => stone.material === pieces.trim && centre(stone) === 5.5 &&
    Math.min(...along(stone, 1)) === 0);
  expect(surround).toHaveLength(1);
  expect(shell.find(({ shoulders, id }) => shoulders && id === pieces.door)!.shoulders).toBe(pieces.trim);
  // Every pinned window gets a sill.
  expect(stones.filter((stone) => stone.material === pieces.trim && stone !== surround[0]))
    .toHaveLength(plan.massing!.windows!.length);
  expect(members.sill.thickness).toBeGreaterThan(0);
  // The belfry front is too narrow for the entrance lamp beside the surround, and no other wall takes it.
  expect(shell.some(({ id }) => id === 'wall_lamp')).toBe(false);
  const wide = { ...plan, massing: { ...plan.massing!, blocks: plan.massing!.blocks.map((block) =>
    block.id === 'belfry' ? { ...block, x: 3, width: 5 } : block),
  windows: plan.massing!.windows!.filter(({ id }) => id === 'belfry-front') } };
  const lamps = assembleArchitectureShell(wide, spriteKit).filter(({ id }) => id === 'wall_lamp');
  expect(lamps).toHaveLength(1);
  expect(Math.abs(lamps[0].position[0] - 5.5)).toBeLessThan(1.5);
});

it('builds parapets, a front frieze and roof props on a flat massing block, and open rims round a hole', () => {
  const desertKit = { ...parseArchitectureKit(middleEasternKit.source, manifest, libraryMaterials),
    appearance: appearanceSchema.parse(middleEasternKit.appearance) };
  // The solid parapet round the hole is under test, so the kit's court railing does not replace it.
  desertKit.appearance.pieces.railing = '';
  const { pieces, roof: look, members } = desertKit.appearance;
  const flat = (holes = false): Building => ({ ...(desertHouse as Building),
    floors: [{ ...(desertHouse as Building).floors[0], openings: [{ id: 'entrance', kind: 'door', x: 6, y: 11 }],
      footprint: [{ x: 0, y: 0, width: 12, depth: 12 }] }],
    massing: { blocks: [{ id: 'main', x: 0, y: 0, width: 8, depth: 6, storeys: 1, roof: { kind: 'flat' } }],
      ...(holes ? { holes: [{ id: 'court', x: 3, y: 2, width: 2, depth: 2 }] } : {}),
      entrance: { id: 'entrance', x: 4, y: 5, side: 'south' } } });
  const shell = assembleArchitectureShell(flat(), desertKit).filter(({ interiorOnly }) => !interiorOnly);
  expect(shell.some(({ id }) => id === 'exterior-roof')).toBe(false);
  expect(shell.find(({ id }) => id === 'exterior-deck')!.material).toBe(pieces.wall);
  const [, wallHeight] = desertKit.geometry.find(({ id }) => id === 'exterior_wall')!.sizeTiles;
  const parapets = shell.filter(({ roof, material, position }) => roof && material === pieces.wall && position[1] === wallHeight);
  expect(parapets).toHaveLength(4);
  const friezes = shell.filter(({ material }) => material === pieces.frieze);
  expect(friezes).toHaveLength(1);
  expect(friezes[0].position[2]).toBeGreaterThan(-0.1);
  const merlonBase = wallHeight + look.parapetHeight + members.coping.thickness / desertKit.pixelsPerTile;
  expect(shell.filter(({ material, position }) => material === pieces.wall && position[1] === merlonBase).length).toBeGreaterThan(8);
  expect(shell.some(({ castShadow, roof }) => castShadow && roof)).toBe(true);

  // A kit may pave its decks and crenellate only the front parapet.
  const frontOnly = { ...desertKit, appearance: { ...desertKit.appearance, roof: { ...look, merlonSides: false },
    pieces: { ...pieces, deck: pieces.foundation } } };
  const paved = assembleArchitectureShell(flat(), frontOnly).filter(({ interiorOnly }) => !interiorOnly);
  expect(paved.find(({ id }) => id === 'exterior-deck')!.material).toBe(pieces.foundation);
  const frontMerlons = paved.filter(({ material, position }) => material === pieces.wall && position[1] === merlonBase);
  expect(frontMerlons.length).toBeGreaterThan(4);
  // The front parapet runs along the block's south edge, the plan's last row.
  expect(frontMerlons.every(({ position }) => position[2] > -0.5)).toBe(true);

  const court = assembleArchitectureShell(flat(true), desertKit).filter(({ interiorOnly }) => !interiorOnly);
  // The rims round the court have no merlons, no frieze, and reach across the corners they meet.
  const rims = court.filter(({ roof, material, position }) => roof && material === pieces.wall && position[1] === wallHeight);
  expect(rims).toHaveLength(8);
  expect(court.filter(({ material }) => material === pieces.frieze)).toHaveLength(1);
  expect(court.filter(({ material, position }) => material === pieces.wall && position[1] === merlonBase).length)
    .toBe(shell.filter(({ material, position }) => material === pieces.wall && position[1] === merlonBase).length);
  expect(court.some(({ id, turn }) => id === 'wall_lamp' && turn === 0)).toBe(true);
});

it('fills, rakes, caps and vents a front gable massing block', () => {
  const plan: Building = { ...terraceHouse(), massing: {
    blocks: [{ id: 'main', x: 0, y: 0, width: 4, depth: 2, storeys: 1, roof: { kind: 'gable', ridge: 'y', rise: 1.25 } }],
    entrance: { id: 'entrance', x: 2, y: 1, side: 'south' } } };
  const shell = assembleArchitectureShell(plan, kit).filter(({ interiorOnly }) => !interiorOnly);
  const { pieces } = kit.appearance;
  expect(shell.find(({ id }) => id === 'exterior-gable')!.material).toBe(pieces.gableFill);
  // The kit's outlined timber rakes and ridge are built as surfaces: boards down both slopes at the front, and a cap
  // along the middle.
  const corners = (id: string) => {
    const vertices = shell.find((piece) => piece.id === id)!.surface!.vertices;
    return vertices.filter((_, i) => i % 3 === 0).map((x, i) => [x, vertices[3 * i + 1], vertices[3 * i + 2]]);
  };
  const rakes = corners('exterior-rake-boards').filter(([, , z]) => z > 0);
  expect(rakes.some(([x]) => x < 2) && rakes.some(([x]) => x > 2)).toBe(true);
  const ridge = corners('exterior-ridge-caps').map(([x]) => x);
  expect((Math.min(...ridge) + Math.max(...ridge)) / 2).toBeCloseTo(2);
  expect(shell.some(({ id }) => id === pieces.vent)).toBe(true);
});

it('keeps the authored court open through the floor, deck, and compact collision', () => {
  const plan = courtyardHouse as Building;
  const courtKit = {
    ...parseArchitectureKit(middleEasternKit.source, manifest, libraryMaterials),
    appearance: appearanceSchema.parse(middleEasternKit.appearance),
  };
  // The sills are under test, so the kit's window surround does not replace them.
  courtKit.appearance.pieces.windowSurround = '';
  // The authored windows are under test, so the kit's bay rules add none.
  courtKit.appearance.bays = { width: 3, windows: [] };
  expect(validateBuildingPlan(plan, courtKit)).toEqual([]);
  const shell = assembleArchitectureShell(plan, courtKit);
  // Both gallery windows face into the court, each with its size's art.
  const { pieces: courtPieces } = courtKit.appearance;
  for (const id of ['north-gallery-window', 'west-gallery-window']) {
    const window = plan.massing!.windows!.find((candidate) => candidate.id === id)!;
    const art = { small: courtPieces.smallWindow, medium: courtPieces.window, large: courtPieces.largeWindow }[window.size];
    const turn = wallDirections.find(({ side }) => side === window.side)!.turn;
    expect(shell.some((piece) => piece.id === art && !piece.shoulders && piece.turn === turn)).toBe(true);
  }
  // Every window gets an outlined sill; only door surrounds stand on the ground.
  const sills = shell.filter(({ id, material, surface }) => id === 'exterior-opening-stone' &&
    material === courtPieces.trim && surface!.vertices.every((height, i) => i % 3 !== 1 || height > 0));
  expect(sills).toHaveLength(plan.massing!.windows!.length);
  // The court door opens the hole's south wall, facing north into the court.
  const doors = shell.filter(({ id, shoulders }) => id === courtKit.appearance.pieces.door && !shoulders);
  expect(doors.map(({ turn, position: [x] }) => [turn, x])).toEqual(expect.arrayContaining([
    [wallDirections.find(({ side }) => side === 'north')!.turn, 3.5],
    [wallDirections.find(({ side }) => side === 'south')!.turn, 4.5],
  ]));
  expect(validateBuildingPlan({ ...plan, floors: [{ ...plan.floors[0],
    openings: plan.floors[0].openings.filter(({ id }) => id !== 'courtyard-door') }] }, courtKit))
    .toContain('Link the exterior door courtyard-door to a ground floor door with the same ID.');
  // The kit lights the court's walls, the north-facing ones among them, and the entrance.
  const lamps = shell.filter(({ id }) => id === 'wall_lamp');
  expect(lamps.some(({ turn }) => turn === wallDirections.find(({ side }) => side === 'north')!.turn)).toBe(true);
  expect(lamps.some(({ turn, position: [x] }) => turn === 0 && Math.abs(x - 4.5) < 1.5)).toBe(true);
  const shaft = shell.filter(({ id }) => id === 'floor_slab');
  const [slabWidth, , slabDepth] = courtKit.geometry.find(({ id }) => id === 'floor_slab')!.sizeTiles;
  expect(shell.some(({ id }) => id === 'exterior-deck')).toBe(true);
  expect(shaft.some(({ position: [x, , z], scale }) =>
    Math.abs(x - 6) < slabWidth * scale![0] / 2 &&
    Math.abs(z + 6) < slabDepth * scale![2] / 2)).toBe(false);
  const instance = { id: 'court', buildingId: plan.id, x: 0, y: 0 };
  expect(footprintCollisionCells(plan, instance)).not.toContainEqual({ x: 3, y: 2 });
  expect(footprintCollisionCells(plan, instance)).toContainEqual({ x: 2, y: 2 });
});

describe('the Mediterranean terrace house', () => {
  it('builds the storage wing as a low shed block beside the house', () => {
    const plan = terraceHouseWing();
    expect(validateBuildingPlan(plan, kit)).toEqual([]);
    const pointer = { x: 12, y: 8 };
    const origin = placementOrigin(plan, pointer);
    expect(origin).toEqual(placementOrigin(terraceHouse(), pointer));
    const cells = footprintCollisionCells(plan, { ...origin, id: 'wing-house', buildingId: plan.id });
    expect(cells).toContainEqual({ x: origin.x + 5, y: origin.y });
    expect(cells).not.toContainEqual({ x: origin.x + 5, y: origin.y + 1 });
    expect(cells).not.toContainEqual(pointer);
    const pieces = assembleArchitectureShell(plan, kit);
    // The wing window sits in the wing's front wall, a tile behind the house front.
    expect(pieces).toContainEqual(expect.objectContaining({
      id: kit.appearance.pieces.smallWindow, sprite: true, turn: 0, position: [5.5, expect.closeTo(0.8125), expect.closeTo(-1.0625)],
    }));
    // The shed falls east, so its roof is lowest at the wing's east wall.
    const roof = pieces.find(({ id }) => id === 'exterior-roof')!.surface!.vertices;
    const wingRoof = roof.filter((_, i) => i % 3 === 1 && roof[i - 1] > 5.5 && roof[i - 1] <= 6 && roof[i + 1] > -1);
    expect(Math.max(...wingRoof)).toBeLessThan(2 + 0.75);
    expect(pieces).toContainEqual(expect.objectContaining({ id: 'floor_slab', material: 'base:wood_floor', interiorOnly: true }));
  });

  it('dresses the front and rear walls with stable, kit-selected details', () => {
    const plan = terraceHouse();
    const { rules } = kit.appearance.adornments;
    const ids = rules.flatMap(({ sprites }) => sprites);
    const details = (building: Building) => assembleArchitectureShell(building, kit)
      .filter(({ id }) => ids.includes(id));
    const first = details(plan);
    expect(first).toEqual(details(plan));
    expect(first).not.toEqual(details({ ...plan, id: 'base:other-terrace' }));
    expect(first).toContainEqual(expect.objectContaining({ id: 'wall_lamp', turn: 0 }));
    expect(first.some(({ id, turn }) => ['moss_at_base', 'moss_patch'].includes(id) && turn === 0)).toBe(true);
    expect(first).toContainEqual(expect.objectContaining({ id: 'plaster_hairline', turn: 0 }));
    expect(first.some(({ id, turn }) => ['plaster_crack', 'plaster_hairline'].includes(id) && turn === 1)).toBe(true);
    expect(first.some(({ turn }) => turn === 2)).toBe(true);
    expect(first.every(({ sprite, exteriorOnly }) => sprite && exteriorOnly)).toBe(true);

    const plainKit = parseArchitectureKit(kitDocument.source, manifest, libraryMaterials);
    expect(assembleArchitectureShell(plan, plainKit).some(({ id }) => ids.includes(id))).toBe(false);
  });

  it('keeps the wall tint stable and skips openings and cutaways', () => {
    const plan = terraceHouse();
    const masks = () => assembleArchitectureShell(plan, kit).filter(({ wallTint }) => wallTint);
    const first = masks();
    expect(first).toEqual(masks());
    expect(first).toHaveLength(4);
    expect(first.every(({ exteriorOnly }) => exteriorOnly)).toBe(true);
    const front = first.find(({ turn }) => turn === 0)!.wallTint!;
    expect(front.shades.some((value) => value > 0)).toBe(true);
    // The front door, two to three tiles along, starts at the plinth and interrupts the weathered plaster.
    expect(front.shades[2.5 * kit.pixelsPerTile - front.left]).toBe(0);

    const untinted = structuredClone(kit);
    untinted.appearance.adornments.weathering = { ...untinted.appearance.adornments.weathering, patchShades: 0, dampShades: 0 };
    const shell = assembleArchitectureShell(plan, untinted);
    expect(shell.some(({ wallTint }) => wallTint)).toBe(false);
    expect(shell.filter(({ sprite }) => sprite)).toEqual(
      assembleArchitectureShell(plan, kit).filter(({ sprite }) => sprite),
    );
  });

  it('varies the block width within its range while retaining the entrance and plan', () => {
    const terrace = terraceHouse();
    const plan: Building = { ...terrace, interiorMapId: 'base:terrace-interior', massing: { ...terrace.massing!,
      blocks: terrace.massing!.blocks.map((block) => ({ ...block, widthRange: [3, 5] as [number, number] })) } };
    const identity = { id: 'base:terrace-variant', name: 'Terrace Variant' };
    const first = generateBuildingVariant(plan, kit, 0, identity);
    expect(generateBuildingVariant(plan, kit, 0, identity)).toEqual(first);
    expect(first.massing!.blocks[0].width).not.toBe(plan.massing!.blocks[0].width);
    expect(first).toMatchObject(identity);
    expect(first.interiorMapId).toBeUndefined();
    expect(first.floors).toEqual(plan.floors);
    expect(first.massing!.entrance).toEqual(plan.massing!.entrance);
    expect(validateBuildingPlan(first, kit)).toEqual([]);
    expect(() => generateBuildingVariant(terrace, kit, 0, identity))
      .toThrow('Set a width range on a block to generate a different shape.');
  });

  it('cuts the plan door in the interior walls and the massing entrance in the exterior', () => {
    const plan = terraceHouse();
    const placed = { id: 'terrace-house', buildingId: plan.id, x: 45, y: 9 };
    // The interior wall panel above the plan door.
    const lintel = () => assembleArchitectureShell(plan, kit).find(({ id, position, interiorOnly }) =>
      id === 'exterior_wall' && interiorOnly && position[1] === 2.2 && position[2] > -0.5);
    const door = () => assembleArchitectureShell(plan, kit).find(({ id }) => id === kit.appearance.pieces.door)!;
    expect(lintel()?.position[0]).toBe(3.5);
    expect(door().position[0]).toBe(2.5);
    expect(validateBuildingPlan(plan, kit)).toEqual([]);
    expect(footprintCollisionCells(plan, placed)).not.toContainEqual({ x: 47, y: 10 });
    plan.floors[0].openings[0].x = 2;
    expect(lintel()?.position[0]).toBe(2.5);
    expect(door().position[0]).toBe(2.5);
    plan.massing!.entrance.x = 3;
    expect(door().position[0]).toBe(3.5);
    expect(placementOrigin(plan, { x: 46, y: 10 })).toEqual({ x: 43, y: 9 });
    plan.floors[0].openings[0].x = 0;
    expect(architecturePlanProblems(plan, kit)).toContain(
      'Opening entrance needs a wall cell away from corners.',
    );
  });

  it('builds only the block roof kinds the kit offers', () => {
    const terrace = terraceHouse();
    const plan: Building = { ...terrace, massing: { ...terrace.massing!,
      blocks: terrace.massing!.blocks.map((block) => ({ ...block, roof: { kind: 'flat' as const } })) } };
    expect(architecturePlanProblems(plan, kit)).toContain('The kit does not build flat roofs, as on block main.');
    const flatKit = {
      ...kit,
      appearance: { ...kit.appearance, roof: { ...kit.appearance.roof, kinds: ['flat' as const] } },
    };
    expect(architecturePlanProblems(plan, flatKit)).toEqual([]);
    const shell = assembleArchitectureShell(plan, flatKit);
    expect(shell.some(({ id }) => id === 'exterior-roof')).toBe(false);
    expect(shell.some(({ id }) => id === 'exterior-deck')).toBe(true);
    expect(architecturePlanProblems(terrace, flatKit)).toContain('The kit does not build gable roofs, as on block main.');
  });

  it('closes both ends of a gable whose ridge runs east to west', () => {
    const terrace = terraceHouse();
    const plan: Building = { ...terrace, massing: { ...terrace.massing!, blocks: terrace.massing!.blocks.map((block) =>
      ({ ...block, roof: { kind: 'gable' as const, ridge: 'x' as const, rise: 1 } })) } };
    expect(validateBuildingPlan(plan, kit)).toEqual([]);
    const pieces = assembleArchitectureShell(plan, kit).filter(({ interiorOnly }) => !interiorOnly);
    // The ridge cap runs east to west.
    const ridge = pieces.find(({ id }) => id === 'exterior-ridge-caps')!;
    const extent = (axis: number) => {
      const values = ridge.surface!.vertices.filter((_, i) => i % 3 === axis);
      return Math.max(...values) - Math.min(...values);
    };
    expect(extent(0)).toBeGreaterThan(extent(2));
    expect(ridge.roof).toBe(true);
    const gable = pieces.find(({ id }) => id === 'exterior-gable')!.surface!.vertices;
    const [, wall] = kit.geometry.find(({ id }) => id === 'exterior_wall')!.sizeTiles;
    const ends = new Set(gable.filter((x, i) => i % 3 === 0 && gable[i + 1] > wall).map((x) => Math.round(x)));
    expect(ends).toEqual(new Set([0, 4]));
    // The front wall keeps its plinth, sills and door surround under a side gable.
    expect(pieces.some(({ material }) => material === 'base:stone_dressed')).toBe(true);
    expect(pieces.some(({ id, material }) => id === 'exterior-base' && material === 'base:ashlar_foundation')).toBe(true);
  });

  it('uses the authored slate, window and doorway in the Terrace House façade', () => {
    const plan = terraceHouse();
    const pieces = assembleArchitectureShell(plan, kit);
    // The kit's door is painted, standing on the step riser's threshold one pixel behind the wall face.
    const doorway = pieces.filter(({ id }) => id === kit.appearance.pieces.door);
    expect(doorway).toEqual([expect.objectContaining({ painted: true, exteriorOnly: true, position: [2.5, 0.1875, -0.0625] })]);
    expect(pieces.find(({ id }) => id === 'exterior-roof')).toMatchObject({ material: 'base:roof_slate_coarse' });
    // The slate names its own ridge cap, built as an outlined beam along the ridge.
    const slate = kit.materials.find(({ id }) => id === 'base:roof_slate_coarse')!;
    expect(pieces.find(({ id }) => id === 'exterior-ridge-caps')).toMatchObject({ material: slate.ridgeCap, roof: true });
    // Rake boards run down both slopes at the front gable.
    const rakes = pieces.find(({ id }) => id === 'exterior-rake-boards')!.surface!.vertices;
    const front = rakes.filter((x, i) => i % 3 === 0 && rakes[i + 2] > 0);
    expect(front.some((x) => x < 2) && front.some((x) => x > 2)).toBe(true);
    expect(pieces.find(({ id }) => id === kit.appearance.pieces.smallWindow))
      .toMatchObject({ sprite: true, exteriorOnly: true });
    // The door's stone step is centred on it.
    const step = pieces.find(({ id, material }) => id === 'exterior-opening-stone' && material === 'base:ashlar_foundation')!;
    const stepX = step.surface!.vertices.filter((_, i) => i % 3 === 0);
    expect((Math.min(...stepX) + Math.max(...stepX)) / 2).toBe(2.5);
    // A flat shadow darkens the threshold in front of the door.
    const contact = pieces.filter(({ contactShadow }) => contactShadow);
    expect(contact.filter(({ flat, roof }) => flat && !roof)).toHaveLength(1);
    expect(contact.every(({ exteriorOnly }) => exteriorOnly)).toBe(true);
    expect(pieces.find(({ id }) => id === 'floor_slab')).toMatchObject({ edgeMaterial: 'base:ashlar_foundation' });
    plan.massing!.entrance.x = 3;
    expect(assembleArchitectureShell(plan, kit).find(({ id }) => id === kit.appearance.pieces.door)?.position[0]).toBe(3.5);
  });

  it('rejects a piece whose material is not in the library', () => {
    const [wall] = manifest.geometry;
    const library = libraryMaterials.filter(({ id }) => id !== wall.material);
    expect(() => parseArchitectureKit(kitDocument.source, manifest, library)).toThrow(
      `Piece ${wall.id} references unknown material ${wall.material}.`,
    );
  });

  it('lays a library material by its tile and border', () => {
    const timber = kit.materials.find(({ id }) => id === 'base:timber')!;
    expect(timber).toMatchObject({ file: 'Architecture/Shared materials/timber.aseprite', borderPixels: 1 });
    expect(timber.pixels).toEqual(timber.repeatTiles.map((tiles) => tiles * 16 + 2));
  });

  it('walls a block that stands apart from the rest of the massing', () => {
    const plan = farmhouse();
    plan.floors[0].rooms[0].floor = 'base:terracotta_floor';
    plan.floors[0].rooms[1].floor = 'base:wood_floor';
    const shed = { id: 'shed', x: 8, y: 1, width: 3, depth: 2, storeys: 1, roof: { kind: 'gable' as const, ridge: 'x' as const, rise: 1 } };
    const complex = { ...plan, massing: { ...plan.massing!, blocks: [...plan.massing!.blocks, shed] } };
    expect(architecturePlanProblems(complex, kit)).toEqual([]);
    const walls = assembleArchitectureShell(complex, kit).find(({ id }) => id === 'exterior-wall')!.surface!.vertices;
    // The shed's west wall stands at x 8, clear of the house's east wall at x 6.
    expect(walls.some((x, i) => i % 3 === 0 && x === 8)).toBe(true);
    expect(walls.some((x, i) => i % 3 === 0 && x === 6)).toBe(true);
  });

  it('walls a yard round the house with a gate, and blocks the wall on the map', () => {
    const plan = farmhouse();
    plan.floors[0].rooms[0].floor = 'base:terracotta_floor';
    plan.floors[0].rooms[1].floor = 'base:wood_floor';
    const house = plan.massing!;
    // The house moves into the yard: the yard's south wall runs a tile in front of it, with a gate before the door.
    const moved = { ...house, blocks: house.blocks.map((block) => ({ ...block, x: 1, y: 1 })),
      entrance: { ...house.entrance, x: 5, y: 4 }, windows: house.windows!.map((window) => ({ ...window, x: 2, y: 4 })) };
    const yard = { id: 'yard', closed: true, gates: [{ x: 5, y: 6 }],
      points: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 6 }, { x: 0, y: 6 }] };
    const walled = { ...plan, massing: { ...moved, walls: [yard] } };
    const coping = 'base:stone_dressed';
    const withLook = { ...kit, appearance: { ...kit.appearance,
      compoundWall: { ...kit.appearance.compoundWall, coping, pillarEvery: 0 } } };
    expect(architecturePlanProblems(walled, withLook)).toEqual([]);
    // The yard's south wall stands at the middle of row 6, a tile and a half in front of the house front at row 5.
    const south = assembleArchitectureShell(walled, withLook)
      .filter(({ id, position }) => id === 'exterior_wall' && position[2] === 6.5 - 5);
    // Two runs either side of the gate and the pillars flanking it and at the corners, each with its coping.
    const standing = south.filter(({ position }) => position[1] === 0);
    expect(standing).toHaveLength(6);
    expect(south.filter(({ material }) => material === coping)).toHaveLength(6);
    const cells = footprintCollisionCells(walled, { x: 0, y: 0, id: 'farm', buildingId: walled.id });
    expect(cells).toContainEqual({ x: 4, y: 6 });
    expect(cells).not.toContainEqual({ x: 5, y: 6 });

    const fence = kit.appearance.fences.find(({ id }) => id === 'timber-rails')!;
    const fenced = { ...walled, massing: { ...walled.massing, walls: [{ ...yard, fence: fence.id }] } };
    expect(architecturePlanProblems(fenced, kit)).toEqual([]);
    const rails = assembleArchitectureShell(fenced, kit).filter(({ id, material, position }) =>
      id === 'exterior_wall' && material === fence.material && position[2] === 6.5 - 5 && position[1] > 0);
    expect(rails).toHaveLength(4);
    expect(new Set(rails.map(({ position }) => position[1])).size).toBe(2);
    const wallWidth = kit.geometry.find(({ id }) => id === 'exterior_wall')!.sizeTiles[0];
    expect(rails.every(({ position, scale }) => Math.abs(position[0] - 5.5) > scale![0] * wallWidth / 2)).toBe(true);
    expect(footprintCollisionCells(fenced, { x: 0, y: 0, id: 'farm', buildingId: fenced.id })).toEqual(cells);
    expect(architecturePlanProblems(fenced, { ...kit, appearance: { ...kit.appearance, fences: [] } }))
      .toContain('Wall yard uses missing fence style timber-rails.');
  });

  it('builds two rooms with distinct floors, a partition door and open windows', () => {
    const plan = farmhouse();
    plan.floors[0].rooms[0].floor = 'base:terracotta_floor';
    plan.floors[0].rooms[1].floor = 'base:wood_floor';
    expect(architecturePlanProblems(plan, kit)).toEqual([]);
    const pieces = assembleArchitectureShell(plan, kit);
    const floorMaterials = pieces
      .filter(({ id }) => id === 'floor_slab')
      .map(({ material }) => material);
    expect(new Set(floorMaterials)).toEqual(new Set(['base:terracotta_floor', 'base:wood_floor']));
    expect(
      pieces.some(
        ({ id, turn, position }) =>
          id === 'interior_wall' &&
          turn === 1 &&
          position[0] === 4.5 &&
          position[1] === 2.2 &&
          position[2] === -2.5,
      ),
    ).toBe(true);
    expect(
      pieces.some(
        ({ id, position, exteriorOnly }) =>
          id === 'exterior_wall' && !exteriorOnly && position[0] === 2.5 && position[1] > 2,
      ),
    ).toBe(true);
    expect(pieces.some(({ id }) => id === 'exterior-roof')).toBe(true);
    const narrowWindow = plan.floors[0].openings[2];
    if (narrowWindow.kind !== 'window') throw new Error('Expected the window beside the entrance.');
    narrowWindow.size = 'large';
    expect(architecturePlanProblems(plan, kit)).toContain(
      'Openings window-2 and entrance overlap on the south wall.',
    );
  });

  it('rejects a room finish absent from the selected 3D kit', () => {
    const plan = terraceHouse();
    plan.floors[0].rooms[0].floor = 'missing_floor';
    expect(validateBuildingPlan(plan, kit)).toEqual([
      'Room room uses the floor missing_floor, which the kit does not have.',
    ]);
  });

  it('leaves a shaft above the villa-style stair with a solid landing', () => {
    const plan = twoStoreyFarmhouse();
    for (const floor of plan.floors)
      for (const room of floor.rooms) room.floor = 'base:limestone_paving';
    expect(validateBuildingPlan(plan, kit)).toEqual([]);
    const pieces = assembleArchitectureShell(plan, kit);
    const slab = kit.geometry.find(({ id }) => id === 'floor_slab')!;
    const stair = pieces.find(({ id }) => id === 'stairs')!;
    const upperSlabs = pieces.filter(({ id, floor }) => id === 'floor_slab' && floor === 1);
    const covers = (x: number, z: number) =>
      upperSlabs.some(
        ({ position, scale }) =>
          Math.abs(x - position[0]) < (slab.sizeTiles[0] * scale![0]) / 2 &&
          Math.abs(z - position[2]) < (slab.sizeTiles[2] * scale![2]) / 2,
      );
    // The flight fills its cell from the floor, its foot on the cell's south edge.
    const corners = stair.surface!.vertices;
    const along = (axis: number) => corners.filter((_, i) => i % 3 === axis);
    expect([Math.min(...along(0)), Math.max(...along(0))]).toEqual([2, 3]);
    expect(Math.min(...along(1))).toBe(0);
    expect(Math.max(...along(2))).toBe(-2);
    // Between storeys the slab edge continues the wall rather than the stone base.
    expect(upperSlabs.every(({ edgeMaterial }) => edgeMaterial === 'base:plaster_cream')).toBe(true);
    // It climbs the storey and slab, its side boards a pixel proud.
    expect(Math.max(...along(1))).toBeCloseTo(3.2 + 1 / 16);
    // The upper floor is open over the whole flight, up to the north wall, and solid in front of its foot and
    // beside its top.
    expect(covers(2.5, -1.5)).toBe(true);
    expect(covers(2.5, -2.5)).toBe(false);
    expect(covers(2.5, -6.5)).toBe(false);
    expect(covers(3.5, -6.5)).toBe(true);
    plan.floors[1].innerWalls.push({ x: 2, y: 4, direction: 'east', length: 1 });
    expect(() => assembleArchitectureShell(plan, kit)).toThrow(
      'keep the stair opening clear, with a floor cell north, west or east of its top',
    );
  });
});

describe('the Middle Eastern house', () => {
  it('shares the kit pieces but builds its own flat-roofed style', () => {
    const appearance = appearanceSchema.parse(middleEasternKit.appearance);
    const desertKit = { ...parseArchitectureKit(middleEasternKit.source, manifest, libraryMaterials), appearance };
    expect(appearanceProblems(appearance, desertKit)).toEqual([]);
    const plan = desertHouse as Building;
    expect(validateBuildingPlan(plan, desertKit)).toEqual([]);
    const pieces = assembleArchitectureShell(plan, desertKit);
    expect(pieces.some(({ id }) => id === 'gable_roof')).toBe(false);
    expect(pieces.some(({ material }) => material === 'base:timber')).toBe(false);
    expect(pieces.find(({ id }) => id === 'door_pointed_teal')).toMatchObject({ sprite: true });
    expect(pieces.find(({ id }) => id === 'window_lattice_large')).toMatchObject({ sprite: true });
    // A tiled frieze runs along the parapet, which is crenellated with capped merlons.
    expect(pieces.filter(({ material, roof }) => material === 'base:tile_frieze' && roof)).toHaveLength(1);
    const merlonCaps = pieces.filter(({ id, surface }) => id === 'exterior-piece' &&
      surface!.vertices.some((height, axis) => axis % 3 === 1 && height > 3 + 0.5 + 2 / 16));
    expect(merlonCaps.length).toBeGreaterThan(8);
    // The kit's rules rest a canopy on the door surround's lintel and hang a rain spout under the roof.
    const canopy = pieces.find(({ id }) => id === 'door_canopy')!;
    const door = pieces.find(({ id }) => id === 'door_pointed_teal')!;
    expect(canopy.position[0]).toBeCloseTo(door.position[0], 1);
    // The surround is outlined stone, built as one surface round the door.
    const surround = pieces.find(({ id, material, surface }) => id === 'exterior-opening-stone' &&
      material === 'base:sandstone_dressed' && surface!.vertices.some((x, i) => i % 3 === 0 && x < door.position[0]) &&
      surface!.vertices.some((x, i) => i % 3 === 0 && x > door.position[0]))!;
    const lintelTop = Math.max(...surround.surface!.vertices.filter((_, i) => i % 3 === 1));
    // The canopy's transparent bottom row overlaps the lintel by one art pixel.
    expect(canopy.position[1]).toBeCloseTo(lintelTop - 1 / 16, 1);
    expect(pieces.some(({ id }) => id === 'rain_spout')).toBe(true);
    // Roof rules stand clay jars, rugs and baskets on the deck, inside the parapet, each with a shadow in front.
    const props = pieces.filter(({ id }) => ['roof_jars', 'rolled_rug', 'roof_basket'].includes(id));
    expect(props.length).toBeGreaterThan(0);
    const roofShadows = pieces.filter(({ id, roof, flat }) => id === 'contact_shadow' && roof && flat);
    expect(roofShadows).toHaveLength(props.length);
    for (const { position, roof } of props) {
      expect(roof).toBe(true);
      expect(position[1] + 1 / 16).toBeGreaterThanOrEqual(3);
      expect(-position[2]).toBeGreaterThan(0.4);
      expect(-position[2]).toBeLessThan(5 - 0.4);
      expect(roofShadows.some(({ position: shadow }) =>
        shadow[2] > position[2] && Math.abs(shadow[1] - (position[1] + 1 / 16)) < 0.01)).toBe(true);
    }
  });

  it('keeps roof props off the courtyard parapet', () => {
    const appearance = appearanceSchema.parse(middleEasternKit.appearance);
    const desertKit = { ...parseArchitectureKit(middleEasternKit.source, manifest, libraryMaterials), appearance };
    const plan = courtyardHouse as Building;
    const pieces = assembleArchitectureShell(plan, desertKit);
    const props = pieces.filter(({ id }) => ['roof_jars', 'rolled_rug', 'roof_basket'].includes(id));
    expect(props.length).toBeGreaterThan(0);
    // The art's opaque bottom row stands on the deck, under the transparent row the anchor sits on.
    const decks = pieces.filter(({ id, roof }) => id === 'contact_shadow' && roof).map(({ position: [, y] }) => y - 0.003);
    for (const { position: [, y] } of props) expect(decks.some((deck) => Math.abs(y - (deck - 1 / 16)) < 1e-9)).toBe(true);
    const wall = 0.4;
    for (const court of plan.courtyards!) {
      const far = plan.depth - court.y;
      for (const { position: [x, , z] } of props) {
        const inside = x > court.x - wall && x < court.x + court.width + wall &&
          -z > far - court.depth - wall && -z < far + wall;
        expect(inside).toBe(false);
      }
    }
  });
});
