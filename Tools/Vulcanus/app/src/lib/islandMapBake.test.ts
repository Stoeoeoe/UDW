// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ObjectDefinition } from '../types/object';
import type { EntityType, Tileset } from '../types/schema';
import { bakeIslandMap, islandBakeSurfaceOptions } from './islandMapBake';
import type { IslandElementDefinition, IslandSpecification } from './islandPlanningModel';
import { islandRoadSurface } from './islandRoadSurface';
import { generateIslandCandidates } from './islandPlanner';
import { wildernessExample } from './islandPlanningExample';
import { serializeMap, deserializeMap } from './mapMigration';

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
      'island-specifications/wilderness-island.island-specification.json',
    );
    const definitions = [
      'wilderness-beach',
      'wilderness-forage',
      'wilderness-trail',
      'wilderness-pine',
      'wilderness-stone',
      'wilderness-bush',
      'huge_stone',
      'dirt-track',
      'stone-road',
    ].map((id) => fixture<IslandElementDefinition>(`island-elements/${id}.island-element.json`));
    const object = fixture<ObjectDefinition>('objects/tree.object.json');
    const entity = fixture<EntityType>('entities/foraging-spot.entity.json');
    const tileset = fixture<Tileset>('tilesets/villagetileset.vts');
    const resources = { definitions, objectIds: new Set([object.id]), entityIds: new Set([entity.id]) };
    const [candidate] = generateIslandCandidates(specification, resources, [42]);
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
    expect([...roads.values()].map((road) => road?.terrain)).toEqual(
      expect.arrayContaining(['dirt', 'stone_road', undefined]),
    );
    const id = 'base:wilderness-typed-roads';
    const record = {
      id,
      name: 'Wilderness Typed Roads',
      candidate: { ...candidate, curated: true },
    };
    const { grid } = islandBakeSurfaceOptions(record);
    const options = {
      id,
      name: record.name,
      tileSize: 16,
      baseTileset: tileset,
      tilesets: new Map([[tileset.id, tileset]]),
      objects: [object],
      entityTypes: [entity],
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
    const paved = grid.indexOf('road:stone_road');
    expect(
      map.layers[0].terrainData![map.height - 1 - Math.floor(paved / map.width)][paved % map.width],
    ).toBe('dark_grass');
    const paths = deserializeMap(JSON.parse(JSON.stringify(serializeMap(map)))).spatialPrimitives!
      .paths!;
    expect(paths.map(({ width }) => width)).toEqual([1, 2, 1]);
    expect(paths[0].points.at(-1)).toEqual(paths[1].points[0]);
    expect(paths[1].points[0]).toEqual(paths[2].points[0]);
    expect(paths[1].tags).toContain('surface:stone_road');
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
    const object = fixture<ObjectDefinition>('objects/tree.object.json');
    const entity = fixture<EntityType>('entities/foraging-spot.entity.json');
    const tileset = fixture<Tileset>('tilesets/villagetileset.vts');
    const [candidate] = generateIslandCandidates(
      specification,
      { definitions, objectIds: new Set([object.id]), entityIds: new Set([entity.id]) },
      [42],
    );
    const record = {
      id: 'base:wilderness-hub-seed-42',
      name: 'Wilderness Hub',
      candidate: { ...candidate, curated: true },
    };
    const map = bakeIslandMap(record, {
      id: 'base:wilderness-hub-seed-42',
      name: 'Wilderness Hub Seed 42',
      tileSize: 16,
      baseTileset: tileset,
      tilesets: new Map([[tileset.id, tileset]]),
      objects: [object],
      entityTypes: [entity],
      palette: {
        sea: 'lakewater',
        shallows: 'lakewater',
        sand: 'sand',
        grass: 'grass',
        'dry-grass': 'grass',
        rock: 'dark_grass',
        dirt: 'dirt',
      },
    });
    const roundTrip = deserializeMap(JSON.parse(JSON.stringify(serializeMap(map))));
    expect(roundTrip.layers[0].terrainData).toEqual(map.layers[0].terrainData);
    expect(roundTrip.layers[0].data).toEqual(map.layers[0].data);
    expect(roundTrip.layers[1].objectInstances?.map(({ objectId }) => objectId)).toContain(
      object.id,
    );
    expect(roundTrip.entities.map(({ typeId }) => typeId)).toContain(entity.id);
    const roads = roundTrip.spatialPrimitives!.paths!;
    expect(roads).toHaveLength(3);
    expect(roads[0].points.at(-1)).toEqual(roads[1].points[0]);
    expect(roads[1].points[0]).toEqual(roads[2].points[0]);
    for (const { points } of roads)
      for (const [x, y] of points) expect(roundTrip.layers[0].terrainData![y][x]).toBe('dirt');
    const landing = candidate.instances.find(({ request }) => request === 'landing')!;
    expect(roundTrip.spatialPrimitives!.anchors![0].position).toEqual([
      landing.anchor.x * 16 + 8,
      (candidate.height - 1 - landing.anchor.y) * 16 + 8,
    ]);
    expect(roundTrip.spatialPrimitives!.collisions!.length).toBeGreaterThan(0);
    expect(roundTrip.relief).toEqual({
      levels: candidate.elevation,
      slopes: candidate.slopes,
      ladders: candidate.ladders,
    });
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
