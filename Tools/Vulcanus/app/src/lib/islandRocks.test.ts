// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EntityType, Tileset } from '../types/schema';
import type { ObjectDefinition } from '../types/object';
import { generateIslandCandidates, validateIslandCandidate } from './islandPlanner';
import { wildernessExample } from './islandPlanningExample';
import { islandCandidateResourceSchema, islandSpecificationSchema } from './islandPlanningModel';
import { bakeIslandMap, selectQuickTestIslandTileset } from './islandMapBake';
import { deserializeMap, serializeMap } from './mapMigration';
import { decodeRockHeights, decodeRockTypes, decodeRockVegetation } from './rockHeights';
import { CELLS_PER_TILE } from './groundWeights';
import { SEA_TOP } from './rockMesh';
import { ROCK_PIECE_DEFAULTS } from './rockPieces';
import { mapHasRock } from './mapRockExport';
import { adjacentIslandCells } from './islandRelief';

const fixture = <T>(path: string): T =>
  JSON.parse(
    readFileSync(
      new URL(`../../../../../Assets/Vulcan/0204project/${path}`, import.meta.url),
      'utf8',
    ),
  );

function setup() {
  const { specification, definitions } = wildernessExample('base');
  const resources = {
    definitions,
    objectIds: new Set(['base:tree']),
    entityIds: new Set(['base:foraging-spot']),
    buildings: [],
    buildingExtents: {},
    rockTypeIds: new Set(['base:limestone', 'base:red-volcanic', 'base:sea-boulder', 'base:earth']),
  };
  return { specification, resources };
}

describe('island rock formations and rock pieces', () => {
  it('generates deterministic rock masses, vegetation overrides and standalone rock pieces', () => {
    const { specification, resources } = setup();
    specification.intent.landforms = [
      {
        id: 'north-crag',
        kind: 'rockMass',
        name: 'North Crag',
        enabled: true,
        area: 'north',
        length: { min: 40, max: 60 },
        rockTypeId: 'base:limestone',
        height: 2.5,
        steepness: 1.4,
        vegetation: 'lush',
      },
      {
        id: 'sea-stacks',
        kind: 'rockPieces',
        name: 'Sea Stacks',
        enabled: true,
        zone: 'sea',
        shape: 'stack',
        rockTypeId: 'base:sea-boulder',
        count: { min: 3, max: 6 },
        radius: { min: 0.9, max: 1.8 },
        height: { min: 3, max: 6 },
        minSpacing: 4,
      },
      {
        id: 'coast-boulders',
        kind: 'rockPieces',
        name: 'Shore Boulders',
        enabled: true,
        zone: 'coast',
        shape: 'boulder',
        rockTypeId: 'base:red-volcanic',
        count: { min: 2, max: 4 },
        radius: { min: 0.6, max: 1.2 },
        height: { min: 0.8, max: 1.8 },
        minSpacing: 3,
      },
    ];

    const parsed = islandSpecificationSchema.parse(specification);
    const [first] = generateIslandCandidates(parsed, resources, [42]);
    const [repeat] = generateIslandCandidates(parsed, resources, [42]);
    expect(first).toEqual(repeat);
    expect(first.status).toBe('valid');

    // Candidate JSON validates with all new rock fields.
    const artifact = islandCandidateResourceSchema.parse(
      JSON.parse(
        JSON.stringify({
          id: 'base:rocky-island-candidate',
          name: 'Rocky Island',
          candidate: { ...first, curated: true },
        }),
      ),
    );
    expect(validateIslandCandidate(artifact.candidate, resources).status).toBe('valid');

    // Painted rock mass stays on land and out of reserved landing/trail/site tiles.
    const { width, height, terrain, elevation } = first;
    const heights = decodeRockHeights(first.rockHeights!, width, height, 'test');
    const types = decodeRockTypes(first.rockTypes!, heights, 'test');
    const veg = decodeRockVegetation(first.rockVegetation!, width, height, 'test');
    const cellsWide = width * CELLS_PER_TILE;
    const cellsHigh = height * CELLS_PER_TILE;

    let rockCells = 0;
    let lushCells = 0;
    const reserved = new Set(
      first.instances.flatMap((instance) =>
        [
          instance.anchor,
          ...instance.footprint,
          ...instance.clearance,
          ...instance.corridor,
          ...(instance.boat ? [instance.boat] : []),
        ].map(({ x, y }) => y * width + x),
      ),
    );
    for (let cy = 0; cy < cellsHigh; cy++) {
      for (let cx = 0; cx < cellsWide; cx++) {
        const idx = cy * cellsWide + cx;
        if (heights[idx] <= 0) continue;
        rockCells++;
        expect(types[idx]).toBe('base:limestone');
        if (veg[idx] === 2) lushCells++;
        const tx = Math.floor(cx / CELLS_PER_TILE);
        const ty = height - 1 - Math.floor(cy / CELLS_PER_TILE);
        const tile = ty * width + tx;
        expect(terrain[tile]).not.toBe(0);
        expect(reserved.has(tile)).toBe(false);
      }
    }
    expect(rockCells).toBeGreaterThan(20);
    expect(lushCells).toBe(rockCells);

    // Sea stacks sit in water with sunk baseY; shore boulders sit along the shoreline.
    const stacks = first.rockPieces!.filter((piece) => piece.id.startsWith('sea-stacks-'));
    const boulders = first.rockPieces!.filter((piece) => piece.id.startsWith('coast-boulders-'));
    expect(stacks.length).toBeGreaterThanOrEqual(3);
    expect(stacks.length).toBeLessThanOrEqual(6);
    expect(boulders.length).toBeGreaterThanOrEqual(2);
    expect(boulders.length).toBeLessThanOrEqual(4);
    for (const stack of stacks) {
      expect(stack.rockTypeId).toBe('base:sea-boulder');
      expect(stack.shape).toBe('stack');
      expect(stack.baseY).toBeCloseTo(SEA_TOP - ROCK_PIECE_DEFAULTS.stack.sink);
      const tile = Math.floor(stack.y) * width + Math.floor(stack.x);
      expect(elevation![tile]).toBeLessThan(0);
    }
    for (const boulder of boulders) {
      expect(boulder.rockTypeId).toBe('base:red-volcanic');
      expect(boulder.shape).toBe('boulder');
      const tile = Math.floor(boulder.y) * width + Math.floor(boulder.x);
      const isWater = terrain[tile] === 0;
      expect(
        adjacentIslandCells(tile, width, height).some((next) => (terrain[next] === 0) !== isWater),
      ).toBe(true);
    }

    // Diagnostics report both rockMass and rockPieces landforms.
    expect(first.diagnostics).toContainEqual(
      expect.objectContaining({ id: 'landform/north-crag/rock', outcome: 'satisfied' }),
    );
    expect(first.diagnostics).toContainEqual(
      expect.objectContaining({ id: 'landform/sea-stacks/pieces', outcome: 'satisfied' }),
    );
    expect(first.diagnostics).toContainEqual(
      expect.objectContaining({ id: 'landform/coast-boulders/pieces', outcome: 'satisfied' }),
    );

    // Baking transfers outdoor format and all rock data intact through serialize/deserialize.
    const tileset = fixture<Tileset>('Props/villagetileset.vts');
    const tree = fixture<ObjectDefinition>('Nature/Trees/tree.object.json');
    const forage = fixture<EntityType>('Nature/Foraging/foraging-spot.entity.json');
    const { baseTileset, palette } = selectQuickTestIslandTileset(artifact, [tileset]);
    const baked = bakeIslandMap(artifact, {
      id: 'base:rocky-island-map',
      name: 'Rocky Island',
      tileSize: 16,
      baseTileset,
      palette,
      tilesets: new Map([[tileset.id, tileset]]),
      objects: [tree],
      entityTypes: [forage],
      buildings: [],
      buildingExtents: {},
    });
    expect(baked.format).toBe('outdoor');
    expect(mapHasRock(baked)).toBe(true);
    expect(baked.relief?.rockHeights).toEqual(heights);
    expect(baked.relief?.rockTypes).toEqual(types);
    expect(baked.relief?.rockVegetation).toEqual(veg);
    expect(baked.relief?.rockPieces).toEqual(first.rockPieces);

    const roundTrip = deserializeMap(JSON.parse(JSON.stringify(serializeMap(baked))));
    expect(roundTrip.format).toBe('outdoor');
    expect(roundTrip.relief?.rockHeights).toEqual(heights);
    expect(roundTrip.relief?.rockTypes).toEqual(types);
    expect(roundTrip.relief?.rockVegetation).toEqual(veg);
    expect(roundTrip.relief?.rockPieces).toEqual(first.rockPieces);
  });

  it('rejects missing rock types when palette IDs are supplied', () => {
    const { specification, resources } = setup();
    specification.intent.landforms = [
      {
        id: 'bad-rock',
        kind: 'rockMass',
        name: 'Bad Rock',
        enabled: true,
        area: 'center',
        length: { min: 30, max: 40 },
        rockTypeId: 'base:nonexistent',
        height: 2,
        steepness: 1.5,
        vegetation: 'natural',
      },
    ];
    expect(() => generateIslandCandidates(specification, resources, [42])).toThrow(
      /missing rock type base:nonexistent/,
    );
  });

  it('requires geography for enabled rock landforms and enforces valid min/max ranges', () => {
    const { specification } = setup();
    delete specification.intent.geography;
    specification.intent.landforms = [
      {
        id: 'spires',
        kind: 'rockPieces',
        name: 'Spires',
        enabled: true,
        zone: 'land',
        shape: 'spire',
        rockTypeId: 'base:limestone',
        count: { min: 5, max: 2 },
        radius: { min: 2, max: 1 },
        height: { min: 4, max: 2 },
        minSpacing: 3,
      },
    ];
    expect(() => islandSpecificationSchema.parse(specification)).toThrow(/Geography/);
  });

  it('omits rockVegetation when set to natural and omits rock fields when disabled', () => {
    const { specification, resources } = setup();
    specification.intent.landforms = [
      {
        id: 'natural-rock',
        kind: 'rockMass',
        name: 'Natural Rock',
        enabled: true,
        area: 'center',
        length: { min: 35, max: 50 },
        rockTypeId: 'base:limestone',
        height: 2,
        steepness: 1.2,
        vegetation: 'natural',
      },
      {
        id: 'disabled-pieces',
        kind: 'rockPieces',
        name: 'Disabled Pieces',
        enabled: false,
        zone: 'sea',
        shape: 'stack',
        rockTypeId: 'base:sea-boulder',
        count: { min: 4, max: 4 },
        radius: { min: 1, max: 2 },
        height: { min: 3, max: 5 },
        minSpacing: 4,
      },
    ];
    const [candidate] = generateIslandCandidates(specification, resources, [42]);
    expect(candidate.rockHeights).toBeDefined();
    expect(candidate.rockTypes).toBeDefined();
    expect(candidate.rockVegetation).toBeUndefined();
    expect(candidate.rockPieces).toBeUndefined();
  });

  it('validates and generates the shipped project archetypes with rock formations and pieces', () => {
    const definitions = [
      'Wilderness/wilderness-beach',
      'Wilderness/wilderness-forage',
      'Wilderness/wilderness-trail',
      'Wilderness/wilderness-pine',
      'Wilderness/wilderness-stone',
      'Wilderness/wilderness-bush',
      'Wilderness/wilderness-pond',
      'Wilderness/wilderness-suzanne',
      'Shared/huge_stone',
      'Shared/single_building',
      'Hades/hades-mausoleum',
      'Hades/hades-charred-tree',
      'Hades/hades-road-bandit',
      'Shared/game-trail',
      'Shared/dirt-track',
      'Shared/stone-road',
    ].map((id) => fixture<any>(`Islands/${id}.island-element.json`));
    const objectIds = new Set([
      'base:tree',
      'base:charred-tree',
      'base:loose-stone',
      'base:wild-bush',
      'base:giant-stone',
      'base:wildflower',
      'base:loose-rock',
    ]);
    const entityIds = new Set(['base:foraging-spot', 'base:suzanne', 'base:road-bandit']);
    const rockTypeIds = new Set([
      'base:limestone',
      'base:red-volcanic',
      'base:sea-boulder',
      'base:earth',
      'base:basalt-rock',
    ]);
    const hall = fixture<any>('Architecture/Atlantean/atlantean_hall.building.json');
    const mausoleum = fixture<any>('Architecture/Hades/hades_mausoleum.building.json');
    const mausoleumBake = fixture<any>('buildings/baked/hades_mausoleum/exterior.vbake');
    const resources = {
      definitions,
      objectIds,
      entityIds,
      buildings: [hall, mausoleum],
      buildingExtents: {
        [hall.id]: { x: 0, y: 0, width: 8, depth: 6 },
        [mausoleum.id]: mausoleumBake.extent,
      },
      rockTypeIds,
    };

    const volcanic = islandSpecificationSchema.parse(
      fixture('Islands/Volcanic Spire/volcanic-spire-island.island-specification.json'),
    );
    for (const candidate of generateIslandCandidates(volcanic, resources, [7, 13, 42, 77, 99])) {
      const failed = candidate.diagnostics.filter((d) => d.outcome === 'violated');
      expect(failed, `volcanic-spire-island seed ${candidate.provenance.seed}`).toEqual([]);
      expect(candidate.status).toBe('valid');
      expect(candidate.rockHeights).toBeDefined();
      expect(candidate.rockTypes).toBeDefined();
      expect(candidate.rockVegetation).toBeDefined();
      expect(candidate.rockPieces?.length).toBeGreaterThan(0);
    }

    const wilderness = islandSpecificationSchema.parse(
      fixture('Islands/Wilderness/wilderness-island.island-specification.json'),
    );
    for (const candidate of generateIslandCandidates(wilderness, resources, [7])) {
      const failed = candidate.diagnostics.filter((d) => d.outcome === 'violated');
      expect(failed, `wilderness-island seed ${candidate.provenance.seed}`).toEqual([]);
      expect(candidate.status).toBe('valid');
      expect(candidate.rockHeights).toBeDefined();
      expect(candidate.rockTypes).toBeDefined();
      expect(candidate.rockVegetation).toBeUndefined();
      expect(candidate.rockPieces?.length).toBeGreaterThan(0);
    }

    const hades = islandSpecificationSchema.parse(
      fixture('Islands/Hades/hades-island.island-specification.json'),
    );
    for (const candidate of generateIslandCandidates(hades, resources, [7, 13, 42, 48, 77, 99])) {
      const failed = candidate.diagnostics.filter((d) => d.outcome === 'violated');
      expect(failed, `hades-island seed ${candidate.provenance.seed}`).toEqual([]);
      expect(candidate.instances.filter(({ request }) => request === 'road-bandit')).toHaveLength(1);
      expect(candidate.status).toBe('valid');
      expect(candidate.rockHeights).toBeDefined();
      expect(candidate.rockTypes).toBeDefined();
      expect(candidate.rockVegetation).toBeDefined();
      expect(candidate.rockPieces?.length).toBeGreaterThan(0);
    }
  });
});
