// @vitest-environment node
import { levelCellsOf } from './reliefCells';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Building } from '../types/building';
import type { ObjectDefinition } from '../types/object';
import type { EntityType, Tileset } from '../types/schema';
import { bakeIslandMap, islandBakeSurfaceOptions, selectQuickTestIslandTileset } from './islandMapBake';
import type { IslandElementDefinition, IslandSpecification } from './islandPlanningModel';
import { islandRoadSurface } from './islandRoadSurface';
import { islandSiteScenery } from './islandSiteScenery';
import { generateIslandCandidates } from './islandPlanner';
import { wildernessExample } from './islandPlanningExample';
import { serializeMap, deserializeMap } from './mapMigration';
import { mainTerrainGrid } from './groundWeights';

const fixture = <T>(path: string): T =>
  JSON.parse(
    readFileSync(
      new URL(`../../../../../Assets/Vulcan/0204project/${path}`, import.meta.url),
      'utf8',
    ),
  );

describe('baking a curated Wilderness Island', () => {
  it('keeps the authored Forage Hub, distinct road surfaces and patchy tracks through baking', () => {
    const specification = fixture<IslandSpecification>(
      'Islands/Wilderness/wilderness-island.island-specification.json',
    );
    // Keep this scenery and road comparison on the open island. The building has its own bake test below.
    specification.intent.requests = specification.intent.requests.filter(({ id }) => id !== 'single_building');
    // The test needs a paved road beside patchy dirt tracks with gaps; the island itself uses game trails.
    const trail = specification.intent.requests.find(({ id }) => id === 'trail')!;
    if (trail.placement.kind !== 'trail' || !trail.placement.roadNetwork)
      throw new Error('Expected the Wilderness road network.');
    for (const connection of trail.placement.roadNetwork.connections)
      Object.assign(connection, connection.to === 'huge_stone'
        ? { id: 'stone-road', style: 'base:stone-road' }
        : { style: 'base:dirt-track' });
    const definitions = [
      'Wilderness/wilderness-beach',
      'Wilderness/wilderness-forage',
      'Wilderness/wilderness-trail',
      'Wilderness/wilderness-pine',
      'Wilderness/wilderness-stone',
      'Wilderness/wilderness-bush',
      'Shared/huge_stone',
      'Shared/dirt-track',
      'Shared/game-trail',
      'Wilderness/wilderness-pond',
      'Wilderness/wilderness-suzanne',
      'Shared/stone-road',
    ].map((id) => fixture<IslandElementDefinition>(`Islands/${id}.island-element.json`));
    const object = fixture<ObjectDefinition>('Nature/Trees/tree.object.json');
    const decorations = ['Plants/wildflower', 'Rocks/loose-rock'].map((id) =>
      fixture<ObjectDefinition>(`Nature/${id}.object.json`),
    );
    const obstacles = ['Rocks/giant-stone', 'Rocks/loose-stone', 'Bushes/wild-bush'].map((id) =>
      fixture<ObjectDefinition>(`Nature/${id}.object.json`),
    );
    const objects = [object, ...decorations, ...obstacles];
    const entity = fixture<EntityType>('Nature/Foraging/foraging-spot.entity.json');
    const suzanne = fixture<EntityType>('Props/Decoration/suzanne.entity.json');
    const tileset = fixture<Tileset>('Props/villagetileset.vts');
    const islandTileset = fixture<Tileset>('Nature/island-scenery.vts');
    const resources = {
      definitions,
      objectIds: new Set(objects.map(({ id }) => id)),
      entityIds: new Set([entity.id, suzanne.id]),
      buildings: [],
      buildingExtents: {},
    };
    const islands = generateIslandCandidates(specification, resources, [42, 7]);
    const candidate = islands.find(({ provenance }) => provenance.seed === 42)!;
    const otherSeed = islands.find(({ provenance }) => provenance.seed === 7)!;
    const plain = structuredClone(specification);
    const forage = plain.intent.requests.find(({ id }) => id === 'forage')!;
    if (forage.placement.kind !== 'population' || forage.placement.distribution.kind !== 'site')
      throw new Error('Expected the authored forage sites.');
    delete forage.placement.distribution.scenery;
    const [undecorated] = generateIslandCandidates(plain, resources, [42]);
    expect(candidate.terrain).toEqual(undecorated.terrain);
    expect(candidate.instances).toEqual(undecorated.instances);
    expect(otherSeed.status).toBe('valid');
    const firstSite = candidate.instances.find(({ request }) => request === 'forage')!.anchor;
    const otherSite = otherSeed.instances.find(({ request }) => request === 'forage')!.anchor;
    expect(firstSite).not.toEqual(otherSite);
    for (const [island, site] of [[candidate, firstSite], [otherSeed, otherSite]] as const) {
      const scenery = islandSiteScenery(island);
      expect(scenery[0].position).toEqual({ x: site.x + 1.75, y: site.y + 2.25 });
      expect(scenery.filter(({ placed }) => placed).length).toBeGreaterThan(1);
    }
    const withoutRidge = structuredClone(specification);
    withoutRidge.intent.landforms!.find(({ id }) => id === 'inland-ridge')!.enabled = false;
    const [baseline] = generateIslandCandidates(withoutRidge, resources, [42]);
    expect(baseline.status).toBe('valid');
    expect(candidate.status).toBe('valid');
    // Broad plateaus may merge the ridge's top level into the land around it.
    expect(candidate.diagnostics).toContainEqual(expect.objectContaining({
      id: 'landform/inland-ridge/height', actual: expect.any(Number),
    }));
    expect(candidate.terrain.map((cell) => cell === 0)).toEqual(baseline.terrain.map((cell) => cell === 0));
    expect(candidate.instances.filter(({ geometry }) => geometry === 'line')).toEqual(
      baseline.instances.filter(({ geometry }) => geometry === 'line'),
    );
    const raised = candidate.elevation!.flatMap((level, index) =>
      level > baseline.elevation![index] ? [index] : [],
    );
    expect(raised.length).toBeGreaterThan(0);
    expect(raised.every((index) => index >= candidate.width * Math.floor(candidate.height / 2))).toBe(true);
    expect(candidate.diagnostics).toContainEqual(expect.objectContaining({
      id: 'walk-from-beach', outcome: 'satisfied',
    }));
    expect(candidate.diagnostics.filter(({ id }) => id.startsWith('road/'))).toEqual(
      ['landing-track', 'stone-road', 'forage-track'].map((id) =>
        expect.objectContaining({ id: `road/${id}`, outcome: 'satisfied' }),
      ),
    );
    const roads = islandRoadSurface(candidate);
    expect([...roads.cells.values()].map((road) => road?.terrain)).toEqual(
      expect.arrayContaining(['dirt', 'stone_road', undefined]),
    );
    const id = 'base:wilderness-typed-roads';
    const record = {
      id,
      name: 'Wilderness Typed Roads',
      candidate: { ...candidate, curated: true },
    };
    const { grid, roadGrid } = islandBakeSurfaceOptions(record);
    // Dirt in the ground lies only on placed trails without a style, never left over from planning.
    expect(grid.every((surface, cell) => surface !== 'dirt' || roads.trails.has(cell))).toBe(true);
    const options = {
      id,
      name: record.name,
      tileSize: 16,
      baseTileset: tileset,
      tilesets: new Map([[tileset.id, tileset], [islandTileset.id, islandTileset]]),
      objects,
      entityTypes: [entity, suzanne],
      buildings: [],
      buildingExtents: {},
      palette: {
        sea: 'lakewater',
        shallows: 'lakewater',
        sand: 'sand',
        grass: 'grass',
        'dry-grass': 'grass',
        rock: 'dark_grass',
        dirt: 'dirt',
      },
    };
    expect(() => bakeIslandMap(record, options)).toThrow(/terrain tile type for Stone Road/);
    const map = bakeIslandMap(record, {
      ...options,
      palette: { ...options.palette, 'road:stone_road': 'dark_grass' },
    });
    const scenery = islandSiteScenery(candidate).filter(({ placed }) => placed);
    const bakedObjects = map.layers.flatMap(({ objectInstances }) => objectInstances ?? []);
    const bakedScenery = bakedObjects.filter(({ id }) => id.startsWith('scenery.'));
    expect(bakedScenery).toEqual(scenery.map(({ id, object, position }) => ({
      id,
      objectId: object,
      x: position.x * 16,
      y: (candidate.height - 1 - position.y) * 16 - 1,
    })));
    expect(bakedScenery.some(({ x, y }) => x % 16 !== 0 || y % 16 !== 0)).toBe(true);
    expect(() => bakeIslandMap(record, {
      ...options,
      palette: { ...options.palette, 'road:stone_road': 'dark_grass' },
      objects: objects.map((entry) => entry === decorations[0] ? { ...object, id: entry.id } : entry),
    })).toThrow(/map object without collision/);
    // Roads lie in their own layer above the ground, which keeps its cover under them.
    const paved = roadGrid.indexOf('road:stone_road');
    const row = map.height - 1 - Math.floor(paved / map.width);
    const roadLayer = map.layers.find(({ id }) => id === 'island-roads')!;
    expect(roadLayer.terrainData![row][paved % map.width]).toBe('dark_grass');
    expect(grid[paved]).not.toMatch(/^road:/);
    const ground = mainTerrainGrid(map.layers[0].groundWeights!, map.width, map.height);
    expect(ground[row][paved % map.width]).toBe(options.palette[grid[paved] as 'grass']);
    expect(roadLayer.terrainData!.flat().filter((cell) => cell === null).length).toBeGreaterThan(0);
    const spatial = deserializeMap(JSON.parse(JSON.stringify(serializeMap(map)))).spatialPrimitives!;
    expect(spatial.anchors!.some(({ tags }) => tags?.includes('island-placeholder'))).toBe(false);
    for (const [requestId, object] of [
      ['huge_stone', obstacles[0]], ['stones', obstacles[1]], ['bushes', obstacles[2]],
    ] as const) {
      const placed = bakedObjects.filter(({ objectId }) => objectId === object.id);
      const planned = candidate.instances.filter(({ request }) => request === requestId);
      expect(placed).toHaveLength(planned.length);
      expect(placed.length).toBeGreaterThan(0);
      for (const instance of planned) {
        const { x, y } = placed.find(({ id }) => id === instance.id.replace('/', '-'))!;
        const blocked = object.tiles.filter(({ tileIndex }) => islandTileset.tiles[tileIndex]?.collision?.type === 'full')
          .map((tile) => ({ x: x / 16 + tile.x, y: candidate.height - 1 - y / 16 - tile.y }));
        expect(blocked).toEqual(expect.arrayContaining(instance.footprint));
        expect(blocked).toHaveLength(instance.footprint.length);
      }
    }
    // Styled roads export their painted curve: the patchy dirt tracks in several stretches, the paved road in one
    // that runs between the centres of its end tiles.
    // Every island has exactly one Suzanne: a planned site that blocks walking over a 5 x 5 footprint around her anchor
    // (her four-tile body fits inside), baked as an entity at the anchor's tile centre.
    const suzannes = candidate.instances.filter(({ request }) => request === 'suzanne');
    expect(suzannes).toHaveLength(1);
    expect(suzannes[0].blocksWalking).toBe(true);
    expect(suzannes[0].footprint).toHaveLength(25);
    const baked = map.entities.filter(({ typeId }) => typeId === 'base:suzanne');
    expect(baked).toEqual([
      expect.objectContaining({
        position: [(suzannes[0].anchor.x + 0.5) * 16, (candidate.height - suzannes[0].anchor.y - 0.5) * 16],
      }),
    ]);
    expect(otherSeed.instances.filter(({ request }) => request === 'suzanne')).toHaveLength(1);
    // The pond lies on level ground and bakes as a drawn freshwater body with its water and bank profiles.
    const pond = candidate.instances.find(({ request }) => request === 'pond')!;
    expect(pond.outline!.length).toBeGreaterThan(2);
    expect(candidate.diagnostics).toContainEqual(
      expect.objectContaining({ id: 'pond-level', outcome: 'satisfied' }),
    );
    const pondLevels = new Set(
      [...pond.footprint, ...pond.clearance].map(({ x, y }) => candidate.elevation![y * candidate.width + x]),
    );
    expect(pondLevels.size).toBe(1);
    const ponds = map.layers.find(({ id }) => id === 'island-ponds')!;
    expect(ponds.kind).toBe('water');
    expect(ponds.waterBodies).toEqual([
      expect.objectContaining({ waterType: 'Lake_1', bankProfile: 'River_1', isFreshwater: true }),
    ]);
    const rle = ponds.waterMask!.rle;
    const waterPixels = rle.reduce((sum, value, i) => (i % 2 === 0 && value === 1 ? sum + rle[i + 1] : sum), 0);
    expect(waterPixels).toBeGreaterThan(16 * 16 * 3);
    expect(rle.reduce((sum, value, i) => (i % 2 ? sum + value : sum), 0)).toBe(map.width * map.height * 256);
    const paths = spatial.paths!;
    // Each path names the terrain its road was baked with.
    const stone = paths.filter(({ tags }) => tags.includes('surface:dark_grass'));
    const dirt = paths.filter(({ tags }) => tags.includes('surface:dirt'));
    expect(stone).toHaveLength(1);
    expect(stone[0].width).toBe(2);
    expect(dirt.length).toBeGreaterThan(2);
    expect(dirt.every(({ width }) => width === 1)).toBe(true);
    const ends = [stone[0].points[0], stone[0].points.at(-1)!];
    expect(ends.flat().every((value) => value % 1 === 0.5)).toBe(true);
    expect(paths.flatMap(({ points }) => points).some(([x, y]) => x % 0.5 !== 0 || y % 0.5 !== 0)).toBe(true);
  });

  it('converts the seed 42 forage hub into editable terrain, road paths and linked map assets', () => {
    const { specification, definitions } = wildernessExample('base');
    const trail = specification.intent.requests.find(({ id }) => id === 'trail')!;
    if (trail.placement.kind !== 'trail') throw new Error('Expected the Wilderness dirt trail.');
    trail.placement.roadNetwork = {
      anchors: [
        { id: 'landing', request: 'landing', site: 0 },
        { id: 'hub', request: 'forage', site: 0 },
        { id: 'stop-2', request: 'forage', site: 1 },
        { id: 'stop-3', request: 'forage', site: 2 },
      ],
      connections: [
        { from: 'landing', to: 'hub' },
        { from: 'hub', to: 'stop-2' },
        { from: 'hub', to: 'stop-3' },
      ],
    };
    const object = fixture<ObjectDefinition>('Nature/Trees/tree.object.json');
    const entity = fixture<EntityType>('Nature/Foraging/foraging-spot.entity.json');
    const tileset = fixture<Tileset>('Props/villagetileset.vts');
    const [candidate] = generateIslandCandidates(
      specification,
      { definitions, objectIds: new Set([object.id]), entityIds: new Set([entity.id]), buildings: [], buildingExtents: {} },
      [42],
    );
    const record = {
      id: 'base:wilderness-hub-seed-42',
      name: 'Wilderness Hub',
      candidate: { ...candidate, curated: true },
    };
    const interior = fixture<Tileset>('Architecture/Mediterranean/chapel_interior_tiles.vts');
    const { baseTileset, palette } = selectQuickTestIslandTileset(record, [interior, tileset]);
    expect(baseTileset.id).toBe(tileset.id);
    expect(palette.sea).toBe('lakewater');
    const map = bakeIslandMap(record, {
      id: 'base:wilderness-hub-seed-42',
      name: 'Wilderness Hub Seed 42',
      tileSize: 16,
      baseTileset,
      tilesets: new Map([[tileset.id, tileset]]),
      objects: [object],
      entityTypes: [entity],
      buildings: [],
      buildingExtents: {},
      palette,
    });
    const roundTrip = deserializeMap(JSON.parse(JSON.stringify(serializeMap(map))));
    expect(roundTrip.layers[0].groundWeights).toEqual(map.layers[0].groundWeights);
    const objectLayer = roundTrip.layers.find((layer) => layer.kind === 'object');
    expect(objectLayer?.objectInstances?.map(({ objectId }) => objectId)).toContain(object.id);
    expect(roundTrip.entities.map(({ typeId }) => typeId)).toContain(entity.id);
    const roads = roundTrip.spatialPrimitives!.paths!;
    expect(roads).toHaveLength(3);
    expect(roads[0].points.at(-1)).toEqual(roads[1].points[0]);
    expect(roads[1].points[0]).toEqual(roads[2].points[0]);
    for (const { points } of roads)
      for (const [x, y] of points)
        expect(mainTerrainGrid(roundTrip.layers[0].groundWeights!, roundTrip.width, roundTrip.height)[y][x]).toBe('dirt');
    const landing = candidate.instances.find(({ request }) => request === 'landing')!;
    expect(roundTrip.spatialPrimitives!.anchors![0].position).toEqual([
      landing.anchor.x * 16 + 8,
      (candidate.height - 1 - landing.anchor.y) * 16 + 8,
    ]);
    // Outdoor maps drop legacy baked cliff collision rectangles; runtime terrain owns cliff collision.
    expect(roundTrip.spatialPrimitives!.collisions).toBeUndefined();
    expect(roundTrip.relief).toMatchObject({
      levelCells: levelCellsOf(candidate.elevation!, candidate.width, candidate.height),
      slopes: candidate.slopes,
      ladders: candidate.ladders,
    });
    expect(roundTrip.relief!.moisture).toHaveLength(candidate.width * candidate.height);
    expect(roundTrip.relief!.moisture!.every((value) => value >= 0 && value <= 1)).toBe(true);
    expect(roundTrip.relief!.slopes.some((slope) => slope !== 0)).toBe(true);
    const elevationLayer = map.layers.find((layer) => layer.kind === 'elevation');
    expect(elevationLayer).toBeDefined();
    expect(roundTrip.layers.filter((layer) => layer.kind === 'elevation')).toEqual([elevationLayer]);

    const legacyBake = deserializeMap(serializeMap({
      ...map,
      layers: map.layers.filter((layer) => layer.kind !== 'elevation'),
    }));
    expect(legacyBake.layers.find((layer) => layer.kind === 'elevation')).toEqual(elevationLayer);
    expect(legacyBake.relief).toEqual(map.relief);
  });
});

describe('baking an island with a building', () => {
  it('places the building on the buildings layer with its door on the tile before which the trail ends', () => {
    const cottage = {
      formatVersion: 1,
      id: 'test:cottage',
      name: 'Cottage',
      kit: 'test:kit',
      floors: [],
      roof: {},
      massing: {
        blocks: [{ id: 'main', x: 0, y: 0, width: 4, depth: 3, storeys: 1, roof: { kind: 'flat' } }],
        entrance: { id: 'front', x: 1, y: 2, side: 'south' },
      },
    } as Building;
    const { specification, definitions } = wildernessExample('base');
    definitions.push({
      id: 'base:test-cottage',
      name: 'Cottage',
      tags: ['building'],
      placement: { kind: 'building', building: cottage.id },
    });
    specification.intent.requests.push({
      id: 'house',
      definition: 'base:test-cottage',
      count: { allowed: { min: 1, max: 1 } },
      placement: { kind: 'building' },
    });
    const object = fixture<ObjectDefinition>('Nature/Trees/tree.object.json');
    const entity = fixture<EntityType>('Nature/Foraging/foraging-spot.entity.json');
    const tileset = fixture<Tileset>('Props/villagetileset.vts');
    const [candidate] = generateIslandCandidates(
      specification,
      { definitions, objectIds: new Set([object.id]), entityIds: new Set([entity.id]), buildings: [cottage], buildingExtents: { [cottage.id]: { x: 0, y: 0, width: 4, depth: 3 } } },
      [7],
    );
    const record = { id: 'base:cottage-island', name: 'Cottage Island', candidate: { ...candidate, curated: true } };
    const { baseTileset, palette } = selectQuickTestIslandTileset(record, [tileset]);
    const options = {
      id: 'base:cottage-island',
      name: 'Cottage Island',
      tileSize: 16,
      baseTileset,
      tilesets: new Map([[tileset.id, tileset]]),
      objects: [object],
      entityTypes: [entity],
      buildings: [cottage],
      buildingExtents: { [cottage.id]: { x: 0, y: 0, width: 4, depth: 3 } },
      palette,
    };
    const map = bakeIslandMap(record, options);

    const house = candidate.instances.find(({ request }) => request === 'house')!;
    // The door stands a tile north of the kept tile; in map rows, north is one row up.
    const door = { x: house.anchor.x, y: candidate.height - 1 - (house.anchor.y + 1) };
    expect(map.layers.filter(({ kind }) => kind === 'building').map(({ buildings }) => buildings)).toEqual([
      [{ id: 'house-0', buildingId: cottage.id, x: door.x - 1, y: door.y - 2 }],
    ]);
    expect(() => bakeIslandMap(record, { ...options, buildings: [], buildingExtents: {} })).toThrow(/missing building test:cottage/);
  });
});
