import { describe, expect, it } from 'vitest';
import manifest from '../../../../../../Assets/Vulcan/0204project/assets/kits/mediterranean/manifest.json';
import house from '../../../../../../Assets/Vulcan/0204project/buildings/terrace-house.building.json';
import wingHouse from '../../../../../../Assets/Vulcan/0204project/buildings/terrace-house-wing.building.json';
import courtyardHouse from '../../../../../../Assets/Vulcan/0204project/buildings/courtyard-house.building.json';
import chapel from '../../../../../../Assets/Vulcan/0204project/buildings/chapel.building.json';
import kitDocument from '../../../../../../Assets/Vulcan/0204project/kits/mediterranean.kit.json';
import desertHouse from '../../../../../../Assets/Vulcan/0204project/buildings/middle_eastern.building.json';
import middleEasternKit from '../../../../../../Assets/Vulcan/0204project/kits/middle-eastern.kit.json';
import type { Building } from '../../types/building';
import {
  architecturePlanProblems,
  assembleArchitectureShell,
  parseArchitectureKit,
} from './architectureKit';
import { compactWing, footprintCollisionCells, placementOrigin } from './mapPlacement';
import { generateBuildingVariant } from './buildingVariant';
import { addOpening, openingRefusal } from './edit';
import { floorPlan, withFloor } from './plan';
import { buildGrid, footprintHeight, isFloor, wallDirections } from './grid';
import { findRegions } from './rooms';
import { validateBuildingPlan } from './validate';
import { appearanceProblems, appearanceSchema } from './kitAppearance';
import { farmhouse, twoStoreyFarmhouse } from './farmhouse.fixture';

const kit = { ...parseArchitectureKit(kitDocument.source, manifest), appearance: appearanceSchema.parse(kitDocument.appearance) };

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
  expect(Math.max(...points.map(([, h]) => h))).toBe(7);
  const beam = shell.find(({ id }) => id === 'exterior-wall-beam')!;
  expect(beam.material).toBe(kit.appearance.pieces.frame);
  const band = beam.surface!.vertices;
  expect(band.filter((_, i) => i % 3 === 1)).toEqual(expect.arrayContaining([3.25, 5.75]));
  expect(shell.filter(({ contactShadow }) => contactShadow).map(({ turn }) => turn))
    .toEqual(expect.arrayContaining([0, 1, -1, 2]));
  const plain = assembleArchitectureShell(plan, { ...kit, appearance: { ...kit.appearance,
    facade: { ...kit.appearance.facade, beamHeight: 0 },
  } });
  expect(plain.some(({ id }) => id === beam.id)).toBe(false);
  const posts = shell.find(({ id }) => id === 'exterior-wall-posts')!;
  expect(posts.material).toBe(kit.appearance.pieces.frame);
  const vertices = posts.surface!.vertices;
  const postPoints = vertices.filter((_, i) => i % 3 === 0).map((x, i) => [x, vertices[i * 3 + 1], vertices[i * 3 + 2]]);
  const projection = kit.appearance.facade.trimProjection;
  expect(postPoints).toContainEqual([4 - projection, 0.5, projection]);
  expect(postPoints.some(([x, y, z]) => x === 2 && y === 0.5 && z === -7)).toBe(true);
  expect(postPoints.some(([x, , z]) => x > 4.25 && x < 6.75 && z > 0)).toBe(false);
  const noPosts = assembleArchitectureShell(plan, { ...kit, appearance: { ...kit.appearance,
    facade: { ...kit.appearance.facade, postPixels: 0 },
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
  const variant = generateBuildingVariant(plan, kit, 5, identity);
  expect(variant).toEqual(generateBuildingVariant(plan, kit, 5, identity));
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
    assembleArchitectureShell(building, kit).find((piece) => piece.id === id)!.surface!.vertices.filter((_, i) => i % 3 === 1);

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
  expect(validateBuildingPlan(withMassing({ holes: [{ id: 'cut', x: 0, y: 3, width: 11, depth: 3 }] }), kit))
    .toContain('Blocks must share a wall or overlap, and holes must not split them.');

  const side = withMassing({ entrance: { ...massing.entrance, x: 6, y: 9, side: 'east' } });
  expect(validateBuildingPlan(side, kit)).toEqual([]);
  const door = assembleArchitectureShell(side, kit).find(({ id }) => id === kit.appearance.pieces.door)!;
  expect(door.turn).toBe(wallDirections.find((direction) => direction.side === 'east')!.turn);
});

it('dresses massing openings and keeps entrance details beside the entrance', () => {
  const plan = chapel as Building;
  const shell = assembleArchitectureShell(plan, kit);
  const { pieces, facade } = kit.appearance;
  const pixel = 1 / kit.pixelsPerTile;
  const door = shell.filter(({ id, shoulders }) => id === pieces.door && !shoulders);
  expect(door).toHaveLength(1);
  const [doorX, doorBottom] = door[0].position;
  expect(doorX).toBe(5.5);
  // The door stands on a stone step and is framed by a proud surround.
  expect(doorBottom + pixel).toBeGreaterThan(0);
  expect(shell.some(({ material, position }) => material === pieces.foundation && position[0] === 5.5)).toBe(true);
  expect(shell.filter(({ material, position }) => material === pieces.trim && Math.abs(position[0] - 5.5) < 1 && !position[1]))
    .toHaveLength(2);
  expect(shell.find(({ shoulders, id }) => shoulders && id === pieces.door)!.shoulders).toBe(pieces.trim);
  // Every pinned window gets a sill, turned to its wall.
  const sills = shell.filter(({ sill }) => sill);
  expect(sills).toHaveLength(plan.massing!.windows!.length);
  expect(sills.map(({ turn }) => turn)).toEqual(expect.arrayContaining([0, 1, -1]));
  expect(facade.sillHeightPixels).toBeGreaterThan(0);
  // The belfry front is too narrow for the entrance lamp beside the surround, and no other wall takes it.
  expect(shell.some(({ id }) => id === 'wall_lamp')).toBe(false);
  const wide = { ...plan, massing: { ...plan.massing!, blocks: plan.massing!.blocks.map((block) =>
    block.id === 'belfry' ? { ...block, x: 3, width: 5 } : block),
  windows: plan.massing!.windows!.filter(({ id }) => id === 'belfry-front') } };
  const lamps = assembleArchitectureShell(wide, kit).filter(({ id }) => id === 'wall_lamp');
  expect(lamps).toHaveLength(1);
  expect(Math.abs(lamps[0].position[0] - 5.5)).toBeLessThan(1.5);
});

it('builds parapets, a front frieze and roof props on a flat massing block, and open rims round a hole', () => {
  const desertKit = { ...parseArchitectureKit(middleEasternKit.source, manifest),
    appearance: appearanceSchema.parse(middleEasternKit.appearance) };
  const { pieces, roof: look } = desertKit.appearance;
  const flat = (holes = false): Building => ({ ...(desertHouse as Building), width: 12, depth: 12,
    floors: [{ ...(desertHouse as Building).floors[0], openings: [{ id: 'entrance', kind: 'door', x: 6, y: 11 }] }],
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
  const merlonBase = wallHeight + look.parapetHeight + look.copingPixels / desertKit.pixelsPerTile;
  expect(shell.filter(({ material, position }) => material === pieces.wall && position[1] === merlonBase).length).toBeGreaterThan(8);
  expect(shell.some(({ castShadow, roof }) => castShadow && roof)).toBe(true);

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
  const plan: Building = { ...(house as Building), massing: {
    blocks: [{ id: 'main', x: 0, y: 0, width: 4, depth: 2, storeys: 1, roof: { kind: 'gable', ridge: 'y', rise: 1.25 } }],
    entrance: { id: 'entrance', x: 2, y: 1, side: 'south' } } };
  const shell = assembleArchitectureShell(plan, kit).filter(({ interiorOnly }) => !interiorOnly);
  const { pieces } = kit.appearance;
  expect(shell.find(({ id }) => id === 'exterior-gable')!.material).toBe(pieces.gableFill);
  const rakes = shell.filter(({ id }) => id === pieces.rake);
  expect(rakes.map(({ roll }) => Math.sign(roll!)).sort()).toEqual([-1, 1]);
  expect(rakes.every(({ position }) => position[2] > 0)).toBe(true);
  const ridge = shell.find(({ ridge }) => ridge)!;
  expect(ridge.position[0]).toBe(2);
  expect(shell.some(({ id }) => id === pieces.vent)).toBe(true);
});

it('keeps the authored court open through the floor, deck, and compact collision', () => {
  const plan = courtyardHouse as Building;
  const courtKit = {
    ...parseArchitectureKit(middleEasternKit.source, manifest),
    appearance: appearanceSchema.parse(middleEasternKit.appearance),
  };
  expect(validateBuildingPlan(plan, courtKit)).toEqual([]);
  const shell = assembleArchitectureShell(plan, courtKit);
  const galleryWindows = shell.filter(({ id }) => id === courtKit.appearance.pieces.smallWindow);
  expect(galleryWindows.map(({ turn }) => turn)).toEqual([0, 1]);
  expect(shell.filter(({ sill }) => sill)).toHaveLength(3);
  expect(shell.filter(({ id }) => id === 'wall_lamp')).toHaveLength(4);
  const shaft = shell.filter(({ id }) => id === 'floor_slab');
  const [slabWidth, , slabDepth] = courtKit.geometry.find(({ id }) => id === 'floor_slab')!.sizeTiles;
  expect(shaft.some(({ roof }) => roof)).toBe(true);
  expect(shaft.some(({ position: [x, , z], scale }) =>
    Math.abs(x - 6) < slabWidth * scale![0] / 2 &&
    Math.abs(z + 6) < slabDepth * scale![2] / 2)).toBe(false);
  const instance = { id: 'court', buildingId: plan.id, x: 0, y: 0 };
  expect(footprintCollisionCells(plan, instance)).not.toContainEqual({ x: 3, y: 2 });
  expect(footprintCollisionCells(plan, instance)).toContainEqual({ x: 2, y: 2 });
});

describe('the Mediterranean terrace house', () => {
  it('paints and removes the wing window through the ground-floor openings', () => {
    const plan = structuredClone(wingHouse) as Building;
    const floor = floorPlan(plan, 0);
    const bare = { ...floor, openings: floor.openings.filter(({ id }) => id !== 'wing-window') };
    expect(assembleArchitectureShell(withFloor(plan, 0, bare), kit).some(({ wing, sprite }) => wing && sprite)).toBe(false);
    expect(openingRefusal(bare, 'window', 7, 2, true)).toBeNull();
    const painted = withFloor(plan, 0, addOpening(bare, 'window', 7, 2, 'small'));
    expect(validateBuildingPlan(painted, kit)).toEqual([]);
    expect(assembleArchitectureShell(painted, kit)).toContainEqual(expect.objectContaining({
      id: kit.appearance.pieces.smallWindow, wing: true, sprite: true,
    }));
  });
  it('connects the storage wing without moving the entrance or blocking the outside corner', () => {
    const plan = structuredClone(wingHouse) as Building;
    expect(validateBuildingPlan(plan, kit)).toEqual([]);
    expect(compactWing(plan)).toEqual({ x: 4, y: 0, width: 2, depth: 1 });
    const pointer = { x: 12, y: 8 };
    const origin = placementOrigin(plan, pointer);
    expect(origin).toEqual(placementOrigin(house as Building, pointer));
    const cells = footprintCollisionCells(plan, { ...origin, id: 'wing-house', buildingId: plan.id });
    expect(cells).toContainEqual({ x: origin.x + 5, y: origin.y });
    expect(cells).not.toContainEqual({ x: origin.x + 5, y: origin.y + 1 });
    expect(cells).not.toContainEqual(pointer);
    const pieces = assembleArchitectureShell(plan, kit);
    expect(pieces).toContainEqual(expect.objectContaining({ id: 'shed_roof', wing: true, roof: true }));
    expect(pieces).toContainEqual(expect.objectContaining({
      id: 'shed_roof', edgeMaterial: kit.appearance.pieces.roofEdgeMaterial,
    }));
    expect(pieces).toContainEqual(expect.objectContaining({
      id: kit.appearance.pieces.smallWindow, wing: true, sprite: true,
    }));
    expect(pieces.filter(({ wingWall }) => wingWall)).toHaveLength(5);
    expect(pieces.filter(({ sill }) => sill).map(({ wing, material }) => [Boolean(wing), material])).toEqual([
      [false, kit.appearance.pieces.trim], [true, kit.appearance.pieces.trim],
    ]);
    expect(pieces).toContainEqual(expect.objectContaining({ id: 'floor_slab', material: 'wood_floor', wing: true }));
    const sharedWall = pieces.filter(({ id, position, wing }) =>
      id === 'exterior_wall' && !wing && Math.abs(position[0] - 5.8) < 0.0001 && position[2] === -3.5);
    expect(sharedWall).toHaveLength(1);
    expect(sharedWall[0].position[1]).toBe(2.2);
    plan.wing!.passage = 2;
    expect(architecturePlanProblems(plan, kit)).toContain('Put the wing passage between its corners next to a clear room tile.');
  });

  it('dresses the front and rear walls with stable, kit-selected details', () => {
    const plan = structuredClone(house) as Building;
    const { rules } = kit.appearance.adornments;
    const ids = rules.flatMap(({ sprites }) => sprites);
    const details = (building: Building) => assembleArchitectureShell(building, kit)
      .filter(({ id }) => ids.includes(id));
    const first = details(plan);
    expect(first).toEqual(details(plan));
    expect(first).not.toEqual(details({ ...plan, id: 'base:other-terrace' }));
    expect(first).toContainEqual(expect.objectContaining({ id: 'wall_lamp', turn: 0 }));
    expect(first).toContainEqual(expect.objectContaining({ id: 'moss_at_base', turn: 0 }));
    expect(first).toContainEqual(expect.objectContaining({ id: 'plaster_hairline', turn: 0 }));
    expect(first.some(({ id, turn }) => ['plaster_crack', 'plaster_hairline'].includes(id) && turn === 1)).toBe(true);
    expect(first).toContainEqual(expect.objectContaining({ id: 'exposed_masonry', turn: 2 }));
    expect(first.every(({ sprite, exteriorOnly }) => sprite && exteriorOnly)).toBe(true);

    const plainKit = parseArchitectureKit(kitDocument.source, manifest);
    expect(assembleArchitectureShell(plan, plainKit).some(({ id }) => ids.includes(id))).toBe(false);
  });

  it('keeps the wall tint stable and skips openings and cutaways', () => {
    const plan = structuredClone(house) as Building;
    const masks = () => assembleArchitectureShell(plan, kit).filter(({ wallTint }) => wallTint);
    const first = masks();
    expect(first).toEqual(masks());
    expect(first).toHaveLength(4);
    expect(first.every(({ exteriorOnly }) => exteriorOnly)).toBe(true);
    const front = first.find(({ turn }) => turn === 0)!.wallTint!;
    expect(front.alpha.some((value) => value > 0)).toBe(true);
    // The front door starts at the plinth and interrupts the weathered plaster.
    expect(front.alpha[35]).toBe(0);

    const untinted = structuredClone(kit);
    untinted.appearance.adornments.weathering.strength = 0;
    const shell = assembleArchitectureShell(plan, untinted);
    expect(shell.some(({ wallTint }) => wallTint)).toBe(false);
    expect(shell.filter(({ sprite }) => sprite)).toEqual(
      assembleArchitectureShell(plan, kit).filter(({ sprite }) => sprite),
    );
  });

  it('generates a reproducible façade while retaining the archetype entrance and lot', () => {
    const plan = { ...structuredClone(house), interiorMapId: 'base:terrace-interior' } as Building;
    const identity = { id: 'base:terrace-variant', name: 'Terrace Variant' };
    const first = generateBuildingVariant(plan, kit, 0, identity);
    const second = generateBuildingVariant(plan, kit, 1, identity);
    expect(generateBuildingVariant(plan, kit, 0, identity)).toEqual(first);
    expect(first.floors[0].openings).not.toEqual(second.floors[0].openings);
    expect(first).toMatchObject(identity);
    expect(first.interiorMapId).toBeUndefined();
    expect(first.floors[0].rooms).toEqual(plan.floors[0].rooms);
    expect(first.floors[0].openings[0]).toEqual(plan.floors[0].openings[0]);
    expect(plan.floors[0].openings).toEqual(house.floors[0].openings);
    const pointer = { x: 12, y: 8 };
    expect(placementOrigin(first, pointer)).toEqual(placementOrigin(plan, pointer));
    expect(validateBuildingPlan(first, kit)).toEqual([]);
  });

  it('reports a terrace with every front bay occupied', () => {
    const plan = structuredClone(house) as Building;
    for (const x of [2, 4])
      plan.floors[0].openings.push({ id: `window-${x}`, kind: 'window', size: 'small', x, y: 4 });
    expect(validateBuildingPlan(plan, kit)).toEqual([]);
    expect(() => generateBuildingVariant(plan, kit, 0, { id: 'base:copy', name: 'Copy' }))
      .toThrow('This archetype has no room for another front window.');
  });

  it('projects the same door from the full plan into the compact map footprint', () => {
    const plan = structuredClone(house) as Building;
    const placed = { id: 'terrace-house', buildingId: plan.id, x: 45, y: 9 };
    // The wall panel above the entrance, centred on the door art.
    const lintel = () => {
      const pieces = assembleArchitectureShell(plan, kit);
      const door = pieces.find(({ id }) => id === 'door_arch')!;
      return pieces.find(
        ({ id, position, exteriorOnly, roof }) =>
          id === 'exterior_wall' && !exteriorOnly && !roof &&
          position[0] === door.position[0] && position[1] > 1,
      );
    };
    expect(lintel()?.position[0]).toBe(3.5);
    expect(validateBuildingPlan(plan, kit)).toEqual([]);
    expect(footprintCollisionCells(plan, placed)).not.toContainEqual({ x: 47, y: 10 });
    plan.floors[0].openings[0].x = 2;
    expect(lintel()?.position[0]).toBe(2.5);
    expect(placementOrigin(plan, { x: 46, y: 10 })).toEqual({ x: 45, y: 9 });
    expect(footprintCollisionCells(plan, placed)).not.toContainEqual({ x: 46, y: 10 });
    expect(footprintCollisionCells(plan, placed)).toContainEqual({ x: 47, y: 10 });
    plan.floors[0].openings[0].x = 0;
    expect(architecturePlanProblems(plan, kit)).toContain(
      'Opening entrance needs a wall cell away from corners.',
    );
  });

  it('builds a flat roof with a parapet only for kits that offer it', () => {
    const plan = { ...structuredClone(house), roof: { kind: 'flat' } } as Building;
    expect(architecturePlanProblems(plan, kit)).toContain(
      'Choose a front gable or side gable roof for this kit.',
    );
    const flatKit = {
      ...kit,
      appearance: { ...kit.appearance, roof: { ...kit.appearance.roof, kinds: ['flat' as const] } },
    };
    expect(architecturePlanProblems(plan, flatKit)).toEqual([]);
    const roof = assembleArchitectureShell(plan, flatKit).filter(({ roof }) => roof);
    // The deck, four parapet walls, four coping strips and the shadow under the front coping.
    expect(roof).toHaveLength(10);
    expect(roof.some(({ id }) => id === 'gable_roof')).toBe(false);
    const coping = roof.filter(({ material }) => material === 'stone_dressed');
    expect(coping).toHaveLength(4);
    expect(Math.min(...coping.map(({ position }) => position[1]))).toBe(3 + 0.5);
  });

  it('fits the Terrace House side gable to the compact depth and closes both ends', () => {
    const pieces = assembleArchitectureShell(
      { ...house, roof: { kind: 'side-gable' } } as Building,
      kit,
    );
    const roof = pieces.find(({ id }) => id === 'gable_roof')!;
    const ridgeCap = pieces.find(({ id }) => id === 'roof_ridge')!;
    const caps = pieces.filter(({ gable }) => gable);
    const ridge = roof.position[1] + 1.3 * roof.scale![1];
    expect(roof.turn).toBe(1);
    expect(ridgeCap.turn).toBe(roof.turn);
    expect(ridgeCap.roof).toBe(true);
    expect(roof.position[1] + 1.6 * roof.scale![1]).toBeLessThan(4);
    expect(caps.map(({ position }) => position)).toEqual([
      [0.001, 3, -2.5],
      [5.999, 3, -2.5],
    ]);
    // The front wall keeps its plinth, sills and door surround under a side gable.
    expect(pieces.filter(({ material, exteriorOnly }) => material === 'stone_dressed' && exteriorOnly))
      .not.toHaveLength(0);
    expect(pieces.some(({ material, exteriorOnly }) => material === 'ashlar_foundation' && exteriorOnly))
      .toBe(true);
    for (const cap of caps) {
      expect(cap.turn).toBe(roof.turn);
      expect(cap.gable![0]).toBe(5);
      expect(cap.position[1] + cap.gable![1]).toBeCloseTo(ridge);
    }
  });

  it('uses the authored slate, window and doorway in the Terrace House façade', () => {
    const plan = structuredClone(house) as Building;
    const pieces = assembleArchitectureShell(plan, kit);
    const doorway = pieces.find(({ id }) => id === 'door_arch');
    expect(doorway).toMatchObject({
      sprite: true,
      exteriorOnly: true,
    });
    // The art's transparent bottom texel row drops below the threshold.
    expect(doorway!.position.slice(0, 2)).toEqual([3.5, -1 / 16]);
    // Stone fills the corners above the arch at the wall face, so the opening itself is arched.
    expect(pieces.find(({ id, shoulders }) => id === 'door_arch' && shoulders))
      .toMatchObject({ shoulders: 'stone_dressed', exteriorOnly: true });
    // The door sits back in the wall, one compact texture pixel in front of its inner face.
    expect(doorway!.position[2]).toBeCloseTo(-(0.4 - 5 / 32) + 0.002);
    expect(pieces.find(({ id }) => id === 'gable_roof')).toMatchObject({ material: 'roof_slate_coarse' });
    expect(pieces.find(({ id }) => id === 'roof_ridge')).toMatchObject({ material: 'roof_slate_coarse' });
    const rakeBoards = pieces.filter(({ id }) => id === 'timber_beam');
    expect(rakeBoards).toHaveLength(2);
    expect(rakeBoards.every(({ position }) => position[2] > 0)).toBe(true);
    expect(rakeBoards[0]).toMatchObject({ roof: true });
    expect(rakeBoards[0].roll).toBeGreaterThan(0);
    expect(rakeBoards[1].roll).toBe(-rakeBoards[0].roll!);
    expect(pieces.find(({ id }) => id === 'window_arch_glazed')).toMatchObject({
      sprite: true,
      exteriorOnly: true,
    });
    const step = pieces.find(({ material, position }) => material === 'ashlar_foundation' && position[1] < 0);
    expect(step?.position[0]).toBe(3.5);
    expect(step?.position[2]).toBeGreaterThan(0);
    const contact = pieces.filter(({ contactShadow }) => contactShadow);
    expect(contact.filter(({ roll }) => !roll).map(({ position }) => position[0])).toEqual([3.5, 3.5, 3.5, 1.5, 1.5, 3]);
    // The step riser is shaded under its nosing, and a flat shadow darkens the threshold.
    expect(contact.filter(({ flat }) => flat)).toHaveLength(1);
    expect(pieces.find(({ id }) => id === 'floor_slab')).toMatchObject({ edgeMaterial: 'ashlar_foundation' });
    // Door reveals, door surround, window reveals and corner posts cast shadows sideways.
    expect(contact.filter(({ roll }) => roll).map(({ roll }) => Math.sign(roll!)))
      .toEqual([1, -1, -1, 1, 1, -1, 1, -1]);
    expect(contact.every(({ exteriorOnly }) => exteriorOnly)).toBe(true);
    plan.floors[0].openings[0].x = 2;
    expect(
      assembleArchitectureShell(plan, kit).find(({ id }) => id === 'door_arch')?.position[0],
    ).toBe(2.5);
  });

  it('rejects material repeats that do not match the art pixel grid', () => {
    const invalidKit = structuredClone(manifest);
    const material = invalidKit.materials[0];
    material.repeatTiles[0] = 4;
    expect(() => parseArchitectureKit(kitDocument.source, invalidKit)).toThrow(
      `Material ${material.id} must have 16 texture pixels per tile.`,
    );
  });

  it('builds two rooms with distinct floors, a partition door and open windows', () => {
    const plan = farmhouse();
    plan.chimney = undefined;
    plan.roof = { kind: 'front-gable' };
    plan.floors[0].rooms[0].floor = 'terracotta_floor';
    plan.floors[0].rooms[1].floor = 'wood_floor';
    expect(architecturePlanProblems(plan, kit)).toEqual([]);
    const pieces = assembleArchitectureShell(plan, kit);
    const floorMaterials = pieces
      .filter(({ id }) => id === 'floor_slab')
      .map(({ material }) => material);
    expect(new Set(floorMaterials)).toEqual(new Set(['terracotta_floor', 'wood_floor']));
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
    expect(pieces.filter(({ roof }) => roof)).toHaveLength(6);
    const narrowWindow = plan.floors[0].openings[2];
    if (narrowWindow.kind !== 'window') throw new Error('Expected the window beside the entrance.');
    narrowWindow.size = 'large';
    expect(architecturePlanProblems(plan, kit)).toContain(
      'Openings window-2 and entrance overlap on the south wall.',
    );
  });

  it('rejects a room finish absent from the selected 3D kit', () => {
    const plan = structuredClone(house) as Building;
    plan.floors[0].rooms[0].floor = 'missing_floor';
    expect(validateBuildingPlan(plan, kit)).toEqual([
      'Room room uses the floor missing_floor, which the kit does not have.',
    ]);
  });

  it('raises the roof and leaves a shaft above the villa-style stair with a solid landing', () => {
    const plan = twoStoreyFarmhouse();
    plan.chimney = undefined;
    plan.roof.kind = 'front-gable';
    for (const floor of plan.floors)
      for (const room of floor.rooms) room.floor = 'limestone_paving';
    expect(validateBuildingPlan(plan, kit)).toEqual([]);
    const pieces = assembleArchitectureShell(plan, kit);
    const slab = kit.geometry.find(({ id }) => id === 'floor_slab')!;
    const stairs = kit.geometry.find(({ id }) => id === 'stairs')!;
    const stair = pieces.find(({ id }) => id === 'stairs')!;
    const upperSlabs = pieces.filter(({ id, floor }) => id === 'floor_slab' && floor === 1);
    const covers = (x: number, z: number) =>
      upperSlabs.some(
        ({ position, scale }) =>
          Math.abs(x - position[0]) < (slab.sizeTiles[0] * scale![0]) / 2 &&
          Math.abs(z - position[2]) < (slab.sizeTiles[2] * scale![2]) / 2,
      );
    expect(stair.position).toEqual([2.5, 0, -2]);
    // Between storeys the slab edge continues the wall rather than the stone base.
    expect(upperSlabs.every(({ edgeMaterial }) => edgeMaterial === 'plaster_cream')).toBe(true);
    // The ground floor's beam also covers the front of the upper slab, its grain running along it.
    const { beamHeight } = kit.appearance.facade;
    const beams = pieces.filter(({ material, alongGrain }) => material === 'timber' && alongGrain);
    expect(beams.map(({ scale, floor }) => [floor, scale![1] * 3])).toEqual([
      [0, expect.closeTo(beamHeight + slab.sizeTiles[1])],
      [1, expect.closeTo(beamHeight)],
    ]);
    expect(stairs.sizeTiles[1] * stair.scale![1]).toBeCloseTo(3.2);
    expect(pieces.find(({ gable }) => gable)?.position[1]).toBeCloseTo(6.2);
    expect(covers(2.5, -1.5)).toBe(false);
    expect(covers(2.5, -2.5)).toBe(false);
    expect(covers(2.5, -3.5)).toBe(true);
    plan.floors[1].innerWalls.push({ x: 2, y: 4, direction: 'east', length: 1 });
    expect(() => assembleArchitectureShell(plan, kit)).toThrow(
      'keep the stair opening and its north landing clear',
    );
  });
});

describe('the Middle Eastern house', () => {
  it('shares the kit pieces but builds its own flat-roofed style', () => {
    const appearance = appearanceSchema.parse(middleEasternKit.appearance);
    const desertKit = { ...parseArchitectureKit(middleEasternKit.source, manifest), appearance };
    expect(appearanceProblems(appearance, desertKit)).toEqual([]);
    const plan = desertHouse as Building;
    expect(validateBuildingPlan(plan, desertKit)).toEqual([]);
    const pieces = assembleArchitectureShell(plan, desertKit);
    expect(pieces.some(({ id }) => id === 'gable_roof')).toBe(false);
    expect(pieces.some(({ material }) => material === 'timber')).toBe(false);
    expect(pieces.find(({ id }) => id === 'door_pointed_teal')).toMatchObject({ sprite: true });
    expect(pieces.find(({ id }) => id === 'window_lattice_large')).toMatchObject({ sprite: true });
    // A tiled frieze runs along the parapet, which is crenellated with capped merlons.
    expect(pieces.filter(({ material, roof }) => material === 'tile_frieze' && roof)).toHaveLength(1);
    const merlonCaps = pieces.filter(({ material, roof, position }) =>
      material === 'sandstone_dressed' && roof && position[1] > 3 + 0.5 + 2 / 16);
    expect(merlonCaps.length).toBeGreaterThan(8);
    // The kit's rules rest a canopy on the door surround's lintel and hang a rain spout under the roof.
    const canopy = pieces.find(({ id }) => id === 'door_canopy')!;
    const door = pieces.find(({ id }) => id === 'door_pointed_teal')!;
    expect(canopy.position[0]).toBeCloseTo(door.position[0], 1);
    const lintel = pieces.filter(({ material, roof, position: [x] }) =>
      material === 'sandstone_dressed' && !roof && Math.abs(x - door.position[0]) < 0.01)
      .sort((a, b) => b.position[1] - a.position[1])[0];
    const lintelTop = lintel.position[1] + lintel.scale![1] * 3;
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
      expect(position[1]).toBeGreaterThan(3);
      expect(-position[2]).toBeGreaterThan(0.4);
      expect(-position[2]).toBeLessThan(5 - 0.4);
      expect(roofShadows.some(({ position: shadow }) =>
        shadow[2] > position[2] && Math.abs(shadow[1] - position[1]) < 0.01)).toBe(true);
    }
    // Gable-only kinds are not offered by this style.
    expect(architecturePlanProblems({ ...plan, roof: { kind: 'front-gable' } }, desertKit))
      .toContain('Choose a flat roof for this kit.');
  });

  it('keeps roof props off the courtyard parapet', () => {
    const appearance = appearanceSchema.parse(middleEasternKit.appearance);
    const desertKit = { ...parseArchitectureKit(middleEasternKit.source, manifest), appearance };
    const plan = courtyardHouse as Building;
    const pieces = assembleArchitectureShell(plan, desertKit);
    const props = pieces.filter(({ id }) => ['roof_jars', 'rolled_rug', 'roof_basket'].includes(id));
    expect(props.length).toBeGreaterThan(0);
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
