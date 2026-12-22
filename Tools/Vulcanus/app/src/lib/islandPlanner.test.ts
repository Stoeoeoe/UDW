// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generateIslandCandidates, validateIslandCandidate } from './islandPlanner';
import { wildernessExample } from './islandPlanningExample';
import { islandCandidateResourceSchema, islandElementSchema } from './islandPlanningModel';
import { generateGeography, tileIndex, walkingBlockers } from './islandGeography';
import { distance } from './islandConstraints';
import { islandPathNetwork } from './islandPathNetwork';
import { selectedIslandPathStyle } from './islandPathStyles';
import { createTrailGraph } from './islandTrailGraphSchema';
import { createIslandGenerationGraph } from './islandGenerationGraph';
import { adjacentIslandCells, isCliffEdge, islandGroundCoverGrid, islandSlope } from './islandRelief';
import { removeRoadSelection, syncRoadNetwork } from './islandTrailEndpoints';

function wilderness() {
  const { specification, definitions } = wildernessExample('base');
  const resources = {
    definitions,
    objectIds: new Set(['base:tree']),
    entityIds: new Set(['base:foraging-spot']),
    buildings: [],
    buildingExtents: {},
  };
  return { specification, resources };
}

describe('gameplay-first island generation', () => {
  it('bakes a chain or a hub from three named Wilderness forage anchors', () => {
    const { specification, resources } = wilderness();
    const trail = specification.intent.requests.find(({ id }) => id === 'trail')!;
    if (trail.placement.kind !== 'trail') throw new Error('Expected Wilderness dirt trail.');
    const anchors = [
      { id: 'landing', request: 'landing', site: 0 },
      ...[0, 1, 2].map((site) => ({ id: `spot-${site + 1}`, request: 'forage', site })),
    ];
    const chain = [
      { from: 'landing', to: 'spot-1' },
      { from: 'spot-1', to: 'spot-2' },
      { from: 'spot-2', to: 'spot-3' },
    ];
    const hub = [
      { from: 'landing', to: 'spot-1' },
      { from: 'spot-1', to: 'spot-2' },
      { from: 'spot-1', to: 'spot-3' },
    ];
    for (const connections of [chain, hub]) {
      trail.placement.roadNetwork = { anchors, connections };
      const [candidate] = generateIslandCandidates(specification, resources, [42]);
      expect(candidate.status).toBe('valid');
      const road = candidate.instances.find(({ request }) => request === 'trail')!;
      const spots = candidate.instances.filter(({ request }) => request === 'forage');
      expect(road.roadSegments?.map(({ from, to }) => ({ from, to }))).toEqual(connections);
      expect(road.roadSegments?.at(-1)?.centerline[0]).toEqual(
        spots[connections === chain ? 1 : 0].anchor,
      );
      expect(road.roadSegments?.at(-1)?.centerline.at(-1)).toEqual(spots[2].anchor);
      road.roadSegments!.pop();
      const checked = validateIslandCandidate(candidate, resources);
      expect(checked.diagnostics).toContainEqual(
        expect.objectContaining({
          request: 'trail',
          id: connections === chain ? 'road/spot-2/spot-3' : 'road/spot-1/spot-3',
          outcome: 'violated',
        }),
      );
    }
  });

  it('connects the Wilderness forage hub to the walkable edge of Giant Stone', () => {
    const { specification, resources } = wilderness();
    const stone = islandElementSchema.parse(
      JSON.parse(
        readFileSync(
          new URL(
            '../../../../../Assets/Vulcan/0204project/island-elements/huge_stone.island-element.json',
            import.meta.url,
          ),
          'utf8',
        ),
      ),
    );
    resources.definitions.push(stone);
    if (stone.placement.kind === 'population' && stone.placement.asset?.kind === 'object')
      resources.objectIds.add(stone.placement.asset.id);
    specification.intent.requests.push({
      id: 'huge_stone',
      definition: stone.id,
      count: { allowed: { min: 0, max: 1 } },
      placement: { kind: 'population', distribution: { kind: 'site' } },
    });
    const trail = specification.intent.requests.find(({ id }) => id === 'trail')!;
    if (trail.placement.kind !== 'trail') throw new Error('Expected Wilderness dirt trail.');
    trail.placement.width = 2;
    trail.placement.branches = ['huge_stone'];
    const anchors = [
      { id: 'landing', request: 'landing', site: 0 },
      { id: 'hub', request: 'forage', site: 0 },
      { id: 'outer-forage', request: 'forage', site: 1 },
      { id: 'huge_stone', request: 'huge_stone', site: 0 },
    ];
    for (const reverse of [false, true]) {
      const stoneLink = reverse
        ? { from: 'huge_stone', to: 'hub' }
        : { from: 'hub', to: 'huge_stone' };
      trail.placement.roadNetwork = {
        anchors,
        connections: [
          { from: 'landing', to: 'hub' },
          { from: 'hub', to: 'outer-forage' },
          stoneLink,
        ],
      };
      const [candidate] = generateIslandCandidates(specification, resources, [42]);
      expect(candidate.status).toBe('valid');
      const placedStone = candidate.instances.find(({ request }) => request === 'huge_stone')!;
      expect(placedStone.blocksWalking).toBe(true);
      const road = candidate.instances.find(({ request }) => request === 'trail')!;
      const segment = road.roadSegments!.at(-1)!;
      expect(segment).toMatchObject(stoneLink);
      const access = segment.centerline.at(reverse ? 0 : -1)!;
      expect(placedStone.footprint).not.toContainEqual(access);
      expect(placedStone.footprint.some((tile) => distance(tile, access) === 1)).toBe(true);
      for (const tile of placedStone.footprint) expect(road.corridor).not.toContainEqual(tile);
      expect(validateIslandCandidate(candidate, resources).diagnostics).toContainEqual(
        expect.objectContaining({ id: 'road/hub/huge_stone', outcome: 'satisfied' }),
      );
    }
  });

  it('keeps a road bound to the second forage spot when the first anchor is deleted', () => {
    const { specification, resources } = wilderness();
    const trail = specification.intent.requests.find(({ id }) => id === 'trail')!;
    if (trail.placement.kind !== 'trail') throw new Error('Expected Wilderness dirt trail.');
    const network = {
      anchors: [
        { id: 'landing', request: 'landing', site: 0 },
        { id: 'forage', request: 'forage', site: 0 },
        { id: 'forage-2', request: 'forage', site: 1 },
      ],
      connections: [
        { from: 'landing', to: 'forage-2' },
        { from: 'forage-2', to: 'forage' },
      ],
    };
    trail.placement = syncRoadNetwork(
      removeRoadSelection(trail.placement, network, new Set(['forage']), new Set()),
    );
    expect(trail.placement.roadNetwork?.anchors.map(({ id }) => id)).toEqual([
      'landing',
      'forage-2',
    ]);
    const [candidate] = generateIslandCandidates(specification, resources, [42]);
    expect(candidate.status).toBe('valid');
    expect(candidate.diagnostics).toContainEqual(
      expect.objectContaining({ id: 'road/forage-2/landing', outcome: 'satisfied' }),
    );
  });

  it('bakes two Wilderness forage destinations as one dirt trail', () => {
    const { specification, resources } = wilderness();
    const trail = specification.intent.requests.find(({ id }) => id === 'trail')!;
    const forage = specification.intent.requests.find(({ id }) => id === 'forage')!;
    if (trail.placement.kind !== 'trail' || forage.placement.kind !== 'population')
      throw new Error('Expected Wilderness Island trail and forage.');
    specification.intent.requests.push({
      ...forage,
      id: 'forage-west',
      count: { allowed: { min: 1, max: 1 } },
      placement: { ...forage.placement, distribution: { kind: 'fixed', at: { x: 19, y: 18 } } },
    });
    trail.placement.branches = ['forage-west'];
    const [candidate] = generateIslandCandidates(specification, resources, [42]);
    expect(candidate.status).toBe('valid');
    const roads = candidate.instances.filter(({ request }) => request === 'trail');
    expect(roads).toHaveLength(1);
    for (const id of ['forage', 'forage-west']) {
      const destination = candidate.instances.find(({ request }) => request === id)!;
      expect(roads[0].corridor).toContainEqual(destination.anchor);
      expect(candidate.terrain[tileIndex(destination.anchor, candidate.width)]).toBe(2);
    }
    expect(validateIslandCandidate(candidate, resources).diagnostics).toContainEqual(
      expect.objectContaining({ id: 'trail-access', outcome: 'satisfied' }),
    );
    trail.placement.branches = ['forage'];
    expect(() => generateIslandCandidates(specification, resources, [42])).toThrow(
      /distinct features/,
    );
  });

  it('produces deterministic, saveable wilderness candidates with a reachable forage site', () => {
    const { specification, resources } = wilderness();
    const batch = generateIslandCandidates(specification, resources, [42, 43]);
    expect(batch).toEqual(generateIslandCandidates(specification, resources, [42, 43]));
    expect(batch.every(({ status }) => status === 'valid')).toBe(true);
    const first = batch.find(({ provenance }) => provenance.seed === 42)!;
    const second = batch.find(({ provenance }) => provenance.seed === 43)!;
    expect(first.terrain).not.toEqual(second.terrain);
    expect(new Set(first.instances.map(({ request }) => request))).toEqual(
      new Set(['landing', 'forage', 'trail', 'trees', 'stones', 'bushes']),
    );
    expect(first.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'boat-access', outcome: 'satisfied' }),
        expect.objectContaining({ id: 'walk-from-beach', outcome: 'satisfied' }),
        expect.objectContaining({ id: 'trail-access', outcome: 'satisfied' }),
      ]),
    );
    const candidate = { ...first, curated: true };
    const artifact = { id: 'base:wilderness-candidate', name: 'Wilderness candidate', candidate };
    expect(islandCandidateResourceSchema.parse(JSON.parse(JSON.stringify(artifact)))).toEqual(
      artifact,
    );
  });

  it('shapes the coastline around a changed boat approach on the same seed', () => {
    const { specification, resources } = wilderness();
    const landing = specification.intent.requests.find(({ id }) => id === 'landing')!;
    if (landing.placement.kind !== 'beach') throw new Error('Expected the wilderness beach.');
    landing.placement.landAccess = { x: 18, y: 11 };
    const [before] = generateIslandCandidates(specification, resources, [42], { budget: 1 });
    landing.placement.landAccess = { x: 26, y: 14 };
    const [after] = generateIslandCandidates(specification, resources, [42], { budget: 1 });
    expect(after.terrain).not.toEqual(before.terrain);
    const beach = after.instances.find(({ request }) => request === 'landing')!;
    expect(beach.boat).toEqual({ x: 26, y: 13 });
    expect(after.terrain[tileIndex(beach.boat!, after.width)]).toBe(0);
    expect(after.terrain[tileIndex(beach.anchor, after.width)]).toBeGreaterThan(0);
  });

  it('builds varied relief and surfaces while keeping Wilderness landings and forage reachable', () => {
    const { specification, resources } = wilderness();
    const seeds = [42, 43, 44, 45];
    const batch = generateIslandCandidates(specification, resources, seeds);
    expect(batch).toEqual(generateIslandCandidates(specification, resources, seeds));
    expect(new Set(batch.map(({ elevation }) => JSON.stringify(elevation))).size).toBe(4);
    const surfaces = new Set<string>();
    let cliffs = 0;
    for (const candidate of batch) {
      const { elevation, width, height, terrain } = candidate;
      expect(candidate.status).toBe('valid');
      expect(candidate.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'boat-access', outcome: 'satisfied' }),
          expect.objectContaining({ id: 'walk-from-beach', outcome: 'satisfied' }),
        ]),
      );
      const landing = candidate.instances.find(({ request }) => request === 'landing')!;
      expect(elevation![tileIndex(landing.anchor, width)]).toBe(0);
      expect(elevation![tileIndex(landing.boat!, width)]).toBeLessThan(0);
      for (const { tiles } of islandPathNetwork(candidate, false).routes) {
        expect(
          tiles.every(
            (tile, index) =>
              index === 0 ||
              !isCliffEdge(candidate, tileIndex(tiles[index - 1], width), tileIndex(tile, width)),
          ),
        ).toBe(true);
      }
      for (const [cell, level] of elevation!.entries()) {
        const adjacent = adjacentIslandCells(cell, width, height);
        cliffs += adjacent.filter(
          (next) =>
            terrain[cell] !== 0 &&
            terrain[next] !== 0 &&
            level > elevation![next] &&
            isCliffEdge(candidate, cell, next),
        ).length;
      }
      islandGroundCoverGrid(
        width,
        height,
        elevation!,
        specification.intent.geography!,
        candidate.provenance.seed,
      ).forEach((surface) => surfaces.add(surface));
    }
    expect(cliffs).toBeGreaterThan(0);
    expect([...surfaces]).toEqual(
      expect.arrayContaining(['sea', 'shallows', 'sand', 'grass', 'rock']),
    );

    const temperate = batch.find(({ provenance }) => provenance.seed === 42)!;
    const cover = (climate: 'dry' | 'temperate') =>
      islandGroundCoverGrid(
        temperate.width,
        temperate.height,
        temperate.elevation!,
        { ...specification.intent.geography!, climate },
        42,
      );
    const dryTiles = (climate: 'dry' | 'temperate') =>
      cover(climate).filter((cover) => cover === 'dry-grass').length;
    expect(dryTiles('dry')).toBeGreaterThan(dryTiles('temperate'));
  });

  it('moves Wilderness pine clusters toward preferred ground while preserving the forage walk', () => {
    const { specification, resources } = wilderness();
    specification.intent.geography!.climate = 'dry';
    const pines = specification.intent.requests.find(({ id }) => id === 'trees')!;
    if (pines.placement.kind !== 'population') throw new Error('Expected a pine population.');
    const anchors = (candidate: ReturnType<typeof generateIslandCandidates>[number]) =>
      candidate.instances.filter(({ request }) => request === 'trees').map(({ anchor }) => anchor);
    pines.placement.preferredGround = 'grass';
    const [green] = generateIslandCandidates(specification, resources, [42], { budget: 1 });
    pines.placement.preferredGround = 'dry-grass';
    const [dry] = generateIslandCandidates(specification, resources, [42], { budget: 1 });
    expect(dry.status).toBe('valid');
    expect(anchors(dry)).not.toEqual(anchors(green));
    const ground = islandGroundCoverGrid(
      dry.width,
      dry.height,
      dry.elevation!,
      specification.intent.geography!,
      42,
    );
    const matches = (candidate: typeof dry) =>
      anchors(candidate).filter((anchor) => ground[tileIndex(anchor, dry.width)] === 'dry-grass')
        .length;
    expect(matches(dry)).toBeGreaterThan(matches(green));
    expect(dry.diagnostics).toContainEqual(
      expect.objectContaining({ request: 'forage', id: 'walk-from-beach', outcome: 'satisfied' }),
    );
    expect(validateIslandCandidate(dry, resources).diagnostics).toEqual(dry.diagnostics);
    delete specification.intent.geography;
    expect(() => generateIslandCandidates(specification, resources, [42])).toThrow(
      /Preferred ground requires Geography/,
    );
  });

  it('widens beaches over sea-level land to the beach width, varying along the coast', () => {
    const { specification, resources } = wilderness();
    const [candidate] = generateIslandCandidates(specification, resources, [42]);
    const { width, height, elevation } = candidate;
    const geography = specification.intent.geography!;
    const sand = (beachWidth: { min: number; max: number }) =>
      islandGroundCoverGrid(width, height, elevation!, { ...geography, beachWidth }, 42).flatMap(
        (surface, cell) => (surface === 'sand' ? [cell] : []),
      );
    const narrow = sand({ min: 1, max: 1 });
    const wide = sand({ min: 2, max: 6 });
    expect([...narrow, ...wide].every((cell) => elevation![cell] === 0)).toBe(true);
    // A one-tile beach is the old band beside the water; wider beaches take it and more land behind.
    expect(narrow.every((cell) => adjacentIslandCells(cell, width, height).some((next) => elevation![next] < 0))).toBe(true);
    expect(wide).toEqual(expect.arrayContaining(narrow));
    expect(wide.length).toBeGreaterThan(narrow.length * 1.5);
    expect(sand({ min: 0, max: 0 })).toEqual([]);
  });

  it('covers all land at sea level with sand when sandy lowland is on, and only the beach when it is off', () => {
    const { specification, resources } = wilderness();
    const [candidate] = generateIslandCandidates(specification, resources, [42]);
    const { width, height, elevation } = candidate;
    const geography = specification.intent.geography!;
    const ground = (sandyLowland: boolean) =>
      islandGroundCoverGrid(width, height, elevation!, { ...geography, beachWidth: { min: 1, max: 1 }, sandyLowland }, 42);
    const lowland = elevation!.flatMap((level, cell) => (level === 0 ? [cell] : []));
    const on = ground(true);
    const off = ground(false);
    expect(lowland.every((cell) => on[cell] === 'sand')).toBe(true);
    expect(lowland.some((cell) => off[cell] !== 'sand')).toBe(true);
    // Raised land keeps its cover either way.
    expect(elevation!.every((level, cell) => level === 0 || on[cell] === off[cell])).toBe(true);
  });

  it('keeps every level whole where routes cross ramps on gentler relief', () => {
    const { specification, resources } = wilderness();
    Object.assign(specification.intent.geography!, { relief: 2, shoreRise: 0.6 });
    for (const landform of specification.intent.landforms ?? []) landform.height = Math.min(landform.height, 2);
    // On seed 80 a route crosses an earlier route's ramp sideways.
    const [candidate] = generateIslandCandidates(specification, resources, [80]);
    expect(candidate.elevation!.filter((level) => !Number.isInteger(level))).toEqual([]);
  });

  it('opens steps between levels only along ramps and straight up or down ladders', () => {
    // Rows from the south: a ramp rising east from level 0, then level 0 with a ladder at its west end, then level 1.
    const relief = {
      width: 3,
      elevation: [0, 0, 1, 0, 0, 1, 1, 1, 1],
      slopes: [0, islandSlope.risesEast, 0, 0, 0, 0, 0, 0, 0],
      ladders: [{ x: 0, y: 1 }],
    };
    expect(isCliffEdge(relief, 0, 1)).toBe(false); // onto the ramp's low end
    expect(isCliffEdge(relief, 1, 2)).toBe(false); // off its high end
    expect(isCliffEdge(relief, 1, 4)).toBe(true); // off its side
    expect(isCliffEdge(relief, 4, 5)).toBe(true); // up a cliff
    expect(isCliffEdge(relief, 3, 6)).toBe(false); // up the ladder
    expect(isCliffEdge(relief, 6, 3)).toBe(false); // down the ladder
    expect(isCliffEdge({ ...relief, ladders: [] }, 3, 6)).toBe(true);
    expect(isCliffEdge(relief, 4, 7)).toBe(true); // beside the ladder
  });

  it('rejects a saved candidate whose cliff cuts off a forage site', () => {
    const { specification, resources } = wilderness();
    const [candidate] = generateIslandCandidates(specification, resources, [42]);
    const forage = candidate.instances.find(({ request }) => request === 'forage')!;
    const cell = tileIndex(forage.anchor, candidate.width);
    const elevation = [...candidate.elevation!];
    elevation[cell] = specification.intent.geography!.relief;
    for (const next of adjacentIslandCells(cell, candidate.width, candidate.height)) {
      if (candidate.terrain[next] !== 0) elevation[next] = 0;
    }
    const edited = validateIslandCandidate({ ...candidate, elevation, curated: true }, resources);
    expect(edited).toMatchObject({ status: 'invalid', curated: false });
    expect(edited.diagnostics).toContainEqual(
      expect.objectContaining({ id: 'walk-from-beach', outcome: 'violated' }),
    );
    expect(islandPathNetwork(edited, false).unreachable).toContainEqual(forage.anchor);
  });

  it('plans 5–8 wilderness forage spots and keeps each reachable from the landing', () => {
    const { specification, resources } = wilderness();
    const forage = specification.intent.requests.find(({ id }) => id === 'forage')!;
    const range = { min: 5, max: 8 };
    forage.count = { allowed: range, desired: range };
    const [candidate] = generateIslandCandidates(specification, resources, [42]);
    const sites = candidate.instances.filter(({ request }) => request === 'forage');
    expect(sites.length).toBeGreaterThanOrEqual(5);
    expect(sites.length).toBeLessThanOrEqual(8);
    expect(new Set(sites.map(({ anchor }) => tileIndex(anchor, candidate.width))).size).toBe(
      sites.length,
    );
    expect(
      candidate.instances.find(({ request }) => request === 'trail')?.centerline?.at(-1),
    ).toEqual(sites[0].anchor);
    expect(validateIslandCandidate(candidate, resources)).toMatchObject({
      status: 'valid',
      diagnostics: expect.arrayContaining([
        expect.objectContaining({ request: 'forage', id: 'walk-from-beach', outcome: 'satisfied' }),
      ]),
    });

    const shortest = islandPathNetwork(candidate, false);
    const winding = islandPathNetwork(candidate, true);
    const landing = candidate.instances.find(({ request }) => request === 'landing')!;
    const blockers = walkingBlockers(candidate.instances, candidate.width);
    expect(shortest.unreachable).toEqual([]);
    expect(winding.unreachable).toEqual([]);
    expect(
      new Set(shortest.routes.map(({ tiles }) => tileIndex(tiles[0], candidate.width))),
    ).toEqual(new Set(sites.map(({ anchor }) => tileIndex(anchor, candidate.width))));
    const reached = new Set([tileIndex(landing.anchor, candidate.width)]);
    for (const [i, { tiles }] of winding.routes.entries()) {
      expect(tiles.length).toBeGreaterThanOrEqual(shortest.routes[i].tiles.length);
      expect(tiles.length - 1).toBeLessThanOrEqual(18);
      expect(reached.has(tileIndex(tiles.at(-1)!, candidate.width))).toBe(true);
      reached.add(tileIndex(tiles[0], candidate.width));
      expect(
        tiles.every((tile, index) => {
          const cell = tileIndex(tile, candidate.width);
          return (
            candidate.terrain[cell] !== 0 &&
            !blockers.has(cell) &&
            (index === 0 || distance(tile, tiles[index - 1]) === 1)
          );
        }),
      ).toBe(true);
    }
    expect(
      shortest.routes.some(
        ({ tiles }) =>
          tileIndex(tiles.at(-1)!, candidate.width) !== tileIndex(landing.anchor, candidate.width),
      ),
    ).toBe(true);
  });

  it('varies the wilderness forage count within 3–6 and needs a route to the landing', () => {
    const { specification, resources } = wilderness();
    const candidates = generateIslandCandidates(
      specification,
      resources,
      [40, 41, 42, 43, 44, 45, 46, 47],
    );
    const counts = candidates.map(
      ({ instances }) => instances.filter(({ request }) => request === 'forage').length,
    );
    expect(candidates.every(({ status }) => status === 'valid')).toBe(true);
    expect(counts.every((count) => count >= 3 && count <= 6)).toBe(true);
    expect(new Set(counts).size).toBeGreaterThan(1);

    const candidate = candidates.find(({ provenance }) => provenance.seed === 42)!;
    const forage = candidate.provenance.specification.intent.requests.find(
      ({ id }) => id === 'forage',
    )!;
    const rule = forage.constraints!.find(({ kind }) => kind === 'reachable')!;
    if (rule.kind !== 'reachable') throw new Error('Expected forage reachability.');
    rule.hopRange = { min: 0, max: 1 };
    const checked = validateIslandCandidate(candidate, resources);
    expect(checked.status).toBe('invalid');
    expect(islandPathNetwork(checked, false).unreachable.length).toBeGreaterThan(0);
  });

  it('widens the shoreline and keeps the route from the beach to forage', () => {
    const { specification, resources } = wilderness();
    const [before] = generateIslandCandidates(specification, resources, [42]);
    const landing = specification.intent.requests.find(({ id }) => id === 'landing')!;
    if (landing.placement.kind !== 'beach') throw new Error('Expected the wilderness beach.');
    landing.placement.width = 5;
    const [after] = generateIslandCandidates(specification, resources, [42]);
    const beach = after.instances.find(({ request }) => request === 'landing')!;
    const trail = after.instances.find(({ request }) => request === 'trail')!;
    const forage = after.instances.find(({ request }) => request === 'forage')!;
    expect(after.terrain.map((cell) => cell === 0)).not.toEqual(
      before.terrain.map((cell) => cell === 0),
    );
    expect(trail.centerline?.[0]).toEqual(beach.anchor);
    expect(trail.centerline?.at(-1)).toEqual(forage.anchor);
    expect(after.status).toBe('valid');
    expect(after.diagnostics).toContainEqual(
      expect.objectContaining({ id: 'walk-from-beach', outcome: 'satisfied' }),
    );
  });

  it('varies the wilderness coastline and trail with the seed while keeping the same anchors', () => {
    const { specification, resources } = wilderness();
    const landing = specification.intent.requests.find(({ id }) => id === 'landing')!;
    const forage = specification.intent.requests.find(({ id }) => id === 'forage')!;
    if (landing.placement.kind !== 'beach' || forage.placement.kind !== 'population')
      throw new Error('Expected the wilderness beach and forage.');
    const start = { x: 18, y: 8 };
    const end = { x: 28, y: 22 };
    landing.placement.landAccess = start;
    forage.count = { allowed: { min: 1, max: 1 } };
    forage.constraints = [
      { id: 'walk-from-beach', kind: 'reachable', target: { request: 'landing' } },
    ];
    forage.placement.distribution = { kind: 'fixed', at: end };
    const batch = generateIslandCandidates(specification, resources, [42, 43, 44, 45]);
    expect(batch.every(({ status }) => status === 'valid')).toBe(true);
    const trails = batch.map(
      ({ instances }) => instances.find(({ request }) => request === 'trail')?.centerline,
    );
    for (const trail of trails) {
      expect(trail?.[0]).toEqual(start);
      expect(trail?.at(-1)).toEqual(end);
    }
    expect(new Set(trails.map((trail) => JSON.stringify(trail))).size).toBeGreaterThan(1);
    expect(
      new Set(batch.map(({ terrain }) => terrain.map((cell) => Number(cell === 0)).join(''))).size,
    ).toBeGreaterThan(1);
  });

  it('honors an authored west-facing wilderness landing and routes the boat to open water', () => {
    const { specification, resources } = wilderness();
    const landing = specification.intent.requests.find(({ id }) => id === 'landing')!;
    if (landing.placement.kind !== 'beach') throw new Error('Expected the wilderness beach.');
    landing.placement.facing = 'west';
    const [candidate] = generateIslandCandidates(specification, resources, [42]);
    const beach = candidate.instances.find(({ request }) => request === 'landing')!;
    expect(beach.boat).toEqual({ x: beach.anchor.x - 1, y: beach.anchor.y });
    expect(candidate.status).toBe('valid');
    expect(candidate.diagnostics).toContainEqual(
      expect.objectContaining({ id: 'boat-access', outcome: 'satisfied' }),
    );
  });

  it('revalidates the saved trail after its beach approach loses its dirt surface', () => {
    const { specification, resources } = wilderness();
    const [candidate] = generateIslandCandidates(specification, resources, [42]);
    const trail = candidate.instances.find(({ request }) => request === 'trail')!;
    const terrain = [...candidate.terrain];
    const entrance = tileIndex(trail.anchor, candidate.width);
    expect(terrain[entrance]).toBe(2);
    terrain[entrance] = 1;
    const edited = validateIslandCandidate({ ...candidate, terrain, curated: true }, resources);
    expect(edited).toMatchObject({ status: 'invalid', curated: false });
    expect(edited.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'boat-access', outcome: 'satisfied' }),
        expect.objectContaining({ id: 'trail-access', outcome: 'violated' }),
      ]),
    );
  });

  it('revalidates a saved terrain edit without regenerating its layout', () => {
    const { specification, resources } = wilderness();
    const [candidate] = generateIslandCandidates(specification, resources, [42]);
    const { boat } = candidate.instances.find(({ request }) => request === 'landing')!;
    const terrain = [...candidate.terrain];
    const elevation = [...candidate.elevation!];
    const boatCell = tileIndex(boat!, candidate.width);
    terrain[boatCell] = 1;
    expect(() => validateIslandCandidate({ ...candidate, terrain }, resources)).toThrow(
      /Baked elevation must match/,
    );
    elevation[boatCell] = 0;
    const edited = validateIslandCandidate(
      { ...candidate, terrain, elevation, curated: true },
      resources,
    );
    expect(edited.status).toBe('invalid');
    expect(edited.curated).toBe(false);
    expect(edited.instances).toEqual(candidate.instances);
    expect(edited.diagnostics).toContainEqual(
      expect.objectContaining({
        id: 'boat-access',
        outcome: 'violated',
      }),
    );
  });

  it('checks the nearest landing distance for every tree before keeping curation', () => {
    const { specification, resources } = wilderness();
    const [candidate] = generateIslandCandidates(specification, resources, [42]);
    const landing = candidate.instances.find(({ request }) => request === 'landing')!;
    const distances = candidate.instances
      .filter(({ request }) => request === 'trees')
      .map(({ anchor }) => distance(anchor, landing.anchor));
    const closest = Math.min(...distances);
    const farthest = Math.max(...distances);
    expect(closest).toBeLessThan(farthest);
    const minimum = (closest + farthest) / 2;
    const trees = candidate.provenance.specification.intent.requests.find(
      ({ id }) => id === 'trees',
    )!;
    trees.constraints!.push({
      id: 'landing-distance',
      kind: 'distance',
      target: { request: 'landing' },
      bounds: { allowed: { min: minimum, max: farthest } },
    });

    const checked = validateIslandCandidate({ ...candidate, curated: true }, resources);
    expect(checked).toMatchObject({ status: 'invalid', curated: false });
    expect(checked.diagnostics).toContainEqual(
      expect.objectContaining({
        id: 'landing-distance',
        actual: closest,
        outcome: 'violated',
      }),
    );

    const preference = trees.constraints!.at(-1)!;
    if (preference.kind !== 'distance')
      throw new Error('Expected the landing distance constraint.');
    preference.bounds = {
      allowed: { min: 0, max: farthest },
      desired: { min: minimum, max: farthest },
    };
    const relaxed = validateIslandCandidate(candidate, resources);
    expect(relaxed.status).toBe('valid');
    expect(relaxed.diagnostics).toContainEqual(
      expect.objectContaining({
        id: 'landing-distance',
        actual: closest,
        outcome: 'relaxed',
      }),
    );
    expect(relaxed.penalty).toBeGreaterThan(0);
  });

  it('rejects a grove with a tree pair beyond its maximum separation', () => {
    const { specification, resources } = wilderness();
    const [candidate] = generateIslandCandidates(specification, resources, [42]);
    const anchors = candidate.instances
      .filter(({ request }) => request === 'trees')
      .map(({ anchor }) => anchor);
    const distances = anchors.flatMap((anchor, index) =>
      anchors.slice(index + 1).map((other) => distance(anchor, other)),
    );
    const closest = Math.min(...distances);
    const farthest = Math.max(...distances);
    expect(closest).toBeLessThan(farthest);
    const trees = candidate.provenance.specification.intent.requests.find(
      ({ id }) => id === 'trees',
    )!;
    trees.constraints!.push({
      id: 'grove-span',
      kind: 'separation',
      target: { request: 'trees' },
      bounds: { allowed: { min: closest, max: (closest + farthest) / 2 } },
    });

    const checked = validateIslandCandidate(candidate, resources);
    expect(checked.status).toBe('invalid');
    expect(checked.diagnostics).toContainEqual(
      expect.objectContaining({
        id: 'grove-span',
        actual: farthest,
        outcome: 'violated',
      }),
    );
  });

  it('validates walkability without a painted path and rejects a blocked forage site', () => {
    const { specification, resources } = wilderness();
    const forageRequest = specification.intent.requests.find(({ id }) => id === 'forage')!;
    forageRequest.count = {
      allowed: { min: 1, max: 1 },
    };
    delete specification.intent.pathStyles;
    specification.intent.requests = specification.intent.requests.filter(
      ({ id }) => id !== 'trail',
    );
    const [open] = generateIslandCandidates(specification, resources, [42], {
      geography(input) {
        expect(input.connections.map(({ surface }) => surface)).toEqual(['water', 'land']);
        const result = generateGeography(input);
        expect(result.routes.every((route) => route?.centerline.length)).toBe(true);
        return result;
      },
    });
    expect(open.status).toBe('valid');
    expect(open.terrain).not.toContain(2);
    const forage = resources.definitions.find(({ id }) => id.endsWith('-forage'))!;
    if (forage.placement.kind !== 'population') throw new Error('Expected the forage population.');
    forage.placement.blocksWalking = true;
    const [blocked] = generateIslandCandidates(specification, resources, [42]);
    expect(blocked.status).toBe('invalid');
    expect(islandPathNetwork(blocked, false)).toEqual({
      routes: [],
      unreachable: [blocked.instances.find(({ request }) => request === 'forage')!.anchor],
    });
    expect(blocked.diagnostics).toContainEqual(
      expect.objectContaining({
        id: 'walk-from-beach',
        outcome: 'violated',
      }),
    );
  });

  it('picks one weighted style for the island and paints different terrain for each style', () => {
    const { specification, resources } = wilderness();
    const seeds = [0, 1, 7, 14, 21, 28, 35, 42];
    const batch = generateIslandCandidates(specification, resources, seeds);
    expect(new Set(batch.map(({ provenance }) => selectedIslandPathStyle(provenance)))).toEqual(
      new Set(['shortest', 'scattered', 'deadEnds']),
    );
    expect(batch).toEqual(generateIslandCandidates(specification, resources, seeds));

    const [shortest, scattered, deadEnds, winding] = (
      ['shortest', 'scattered', 'deadEnds', 'winding'] as const
    ).map((style) => {
      specification.intent.pathStyles = [{ option: style, weight: 1 }];
      return generateIslandCandidates(specification, resources, [42])[0];
    });
    const dirtCount = (candidate: typeof shortest) =>
      candidate.terrain.filter((tile) => tile === 2).length;
    expect(dirtCount(scattered)).toBeLessThan(dirtCount(shortest));
    expect(dirtCount(deadEnds)).toBeGreaterThan(dirtCount(shortest));
    expect(winding.terrain).not.toEqual(shortest.terrain);
    for (const { tiles } of islandPathNetwork(shortest, false).routes) {
      expect(tiles.every((point) => shortest.terrain[tileIndex(point, shortest.width)] === 2)).toBe(
        true,
      );
    }
    for (const candidate of [shortest, scattered, deadEnds, winding]) {
      expect(candidate.instances).toEqual(shortest.instances);
      expect(candidate.status).toBe('valid');
      expect(validateIslandCandidate(candidate, resources).terrain).toEqual(candidate.terrain);
    }
  });

  it('routes an authored mask through the trail graph with the same terrain layout and placements', () => {
    const { specification, resources } = wilderness();
    specification.intent.requests = specification.intent.requests.filter(
      ({ id }) => id !== 'trail',
    );
    const graph = createTrailGraph();
    specification.intent.trailGraph = graph;
    const [noise] = generateIslandCandidates(specification, resources, [42]);
    expect(noise.terrain).toContain(2);
    expect(noise.status).toBe('valid');

    graph.nodes.push({
      id: 'texture',
      kind: 'texture',
      position: { x: 170, y: 250 },
      mask: { name: 'Black texture mask', width: 1, height: 1, samples: [0] },
    });
    graph.edges.find(({ input }) => input === 'mask')!.from = 'texture';
    const [masked] = generateIslandCandidates(specification, resources, [42]);
    expect(masked.terrain).not.toContain(2);
    expect(masked.terrain.map((tile) => tile === 0)).toEqual(
      noise.terrain.map((tile) => tile === 0),
    );
    expect(masked.instances).toEqual(noise.instances);
    expect(validateIslandCandidate(masked, resources).status).toBe('valid');
    expect(generateIslandCandidates(specification, resources, [42])).toEqual([masked]);

    graph.edges.find(({ input }) => input === 'mask')!.from = 'seed';
    expect(() => generateIslandCandidates(specification, resources, [42])).toThrow(
      /connections must join matching ports/,
    );
  });

  it('executes the archetype graph and uses the field wired into geography', () => {
    const { specification, resources } = wilderness();
    const [implicit] = generateIslandCandidates(specification, resources, [42]);
    const graph = createIslandGenerationGraph();
    specification.intent.generationGraph = graph;
    const [unmodified] = generateIslandCandidates(specification, resources, [42]);
    expect(unmodified.terrain).toEqual(implicit.terrain);
    expect(unmodified.instances).toEqual(implicit.instances);

    graph.nodes.push({
      id: 'rougher',
      kind: 'noise',
      position: { x: 0, y: 350 },
      scale: 4,
      offset: 16,
    });
    graph.edges.push({ from: 'inputs', to: 'rougher', input: 'attributes' });
    graph.edges.find(({ to, input }) => to === 'geography' && input === 'field')!.from = 'rougher';
    const [rewired] = generateIslandCandidates(specification, resources, [42]);
    expect(rewired.terrain.map((tile) => tile === 0)).not.toEqual(
      unmodified.terrain.map((tile) => tile === 0),
    );
    expect(rewired.status).toBe('valid');
    expect(generateIslandCandidates(specification, resources, [42])).toEqual([rewired]);

    graph.edges.find(({ to, input }) => to === 'geography' && input === 'field')!.from = 'sites';
    expect(() => generateIslandCandidates(specification, resources, [42])).toThrow(
      /connections must join matching ports/,
    );
  });

  it('uses a painted density field to move the authored forage sites and still checks the walk', () => {
    const { specification, resources } = wilderness();
    const graph = createIslandGenerationGraph();
    specification.intent.generationGraph = graph;
    graph.nodes.push({
      id: 'forage-sites',
      kind: 'site',
      position: { x: 0, y: 0 },
      request: 'forage',
    });
    graph.edges.find(({ to, input }) => to === 'connections' && input === 'sites')!.from =
      'forage-sites';
    graph.edges.push({ from: 'sites', to: 'forage-sites', input: 'sites' });
    const [unweighted] = generateIslandCandidates(specification, resources, [42]);
    graph.nodes.push({
      id: 'painted',
      kind: 'texture',
      position: { x: 0, y: 0 },
      mask: { name: 'West shore', width: 2, height: 1, samples: [255, 0] },
    });
    graph.edges.push({ from: 'painted', to: 'forage-sites', input: 'density' });
    const [weighted] = generateIslandCandidates(specification, resources, [42]);
    const forage = (candidate: typeof weighted) =>
      candidate.instances.filter(({ request }) => request === 'forage').map(({ anchor }) => anchor);
    expect(forage(weighted)).not.toEqual(forage(unweighted));
    expect(forage(weighted).every(({ x }) => x < 24)).toBe(true);
    expect(weighted.diagnostics).toContainEqual(
      expect.objectContaining({ id: 'walk-from-beach', outcome: 'satisfied' }),
    );
    expect(validateIslandCandidate(weighted, resources).status).toBe('valid');
    expect(generateIslandCandidates(specification, resources, [42])).toEqual([weighted]);

    graph.edges.find(({ to, input }) => to === 'forage-sites' && input === 'sites')!.from =
      'forage-sites';
    expect(() => generateIslandCandidates(specification, resources, [42])).toThrow(/cycle/);
  });

  it('uses the output wiring to include or omit the generated dirt layer', () => {
    const { specification, resources } = wilderness();
    specification.intent.requests = specification.intent.requests.filter(
      ({ id }) => id !== 'trail',
    );
    specification.intent.pathStyles = [{ option: 'shortest', weight: 1 }];
    const graph = createIslandGenerationGraph();
    specification.intent.generationGraph = graph;
    const [painted] = generateIslandCandidates(specification, resources, [42]);
    expect(painted.terrain).toContain(2);

    graph.edges = graph.edges.filter(({ to, input }) => to !== 'output' || input !== 'surface');
    const [unpainted] = generateIslandCandidates(specification, resources, [42]);
    expect(unpainted.terrain).toEqual(painted.terrain.map((tile) => (tile === 2 ? 1 : tile)));
    expect(unpainted.instances).toEqual(painted.instances);
    expect(unpainted.status).toBe('valid');
  });

  it('adds a new generic prop through data and reports relaxed placement independently of validity', () => {
    const { specification, resources } = wilderness();
    resources.definitions.push({
      id: 'my-mod:pebble',
      name: 'Pebble',
      tags: ['pebble'],
      placement: { kind: 'population', footprint: 1, clearance: 0, blocksWalking: false },
    });
    specification.intent.requests.push({
      id: 'pebbles',
      definition: 'my-mod:pebble',
      placement: { kind: 'population', distribution: { kind: 'random' } },
      count: { allowed: { min: 1, max: 2 }, desired: { min: 2, max: 2 }, weight: 2 },
      constraints: [
        {
          id: 'spacing',
          kind: 'separation',
          target: { request: 'pebbles' },
          bounds: { allowed: { min: 100, max: 200 } },
        },
      ],
    });
    const [candidate] = generateIslandCandidates(specification, resources, [42]);
    expect(candidate.status).toBe('valid');
    expect(candidate.diagnostics).toContainEqual(
      expect.objectContaining({
        id: 'count',
        request: 'pebbles',
        actual: 1,
        outcome: 'relaxed',
      }),
    );
    expect(candidate.penalty).toBeGreaterThan(0);
    specification.intent.requests.at(-1)!.count.allowed.min = 2;
    const [impossible] = generateIslandCandidates(specification, resources, [42], { budget: 2 });
    expect(impossible.status).toBe('invalid');
    expect(impossible.diagnostics).toContainEqual(
      expect.objectContaining({
        id: 'count',
        request: 'pebbles',
        actual: 1,
        outcome: 'violated',
      }),
    );
  });

  it('distinguishes absent positive targets, empty avoidance, and deferred camera checks', () => {
    const { specification, resources } = wilderness();
    const forage = specification.intent.requests.find(({ id }) => id === 'forage')!;
    forage.constraints!.push(
      { id: 'avoid-ruins', kind: 'avoid', target: { tag: 'ruin' } },
      { id: 'visible', kind: 'visibility' },
    );
    const [incomplete] = generateIslandCandidates(specification, resources, [42]);
    expect(incomplete.status).toBe('incomplete');
    expect(incomplete.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'avoid-ruins', outcome: 'satisfied' }),
        expect.objectContaining({ id: 'visible', outcome: 'deferred' }),
      ]),
    );
    expect(
      islandCandidateResourceSchema.safeParse({
        id: 'base:wilderness-candidate',
        name: 'Wilderness',
        candidate: { ...incomplete, curated: true },
      }).success,
    ).toBe(false);
    forage.constraints!.push({ id: 'find-ruins', kind: 'reachable', target: { tag: 'ruin' } });
    const [invalid] = generateIslandCandidates(specification, resources, [42]);
    expect(invalid.status).toBe('invalid');
    expect(invalid.diagnostics).toContainEqual(
      expect.objectContaining({
        id: 'find-ruins',
        outcome: 'violated',
      }),
    );
  });

  it('resolves typed references and rejects invalid input before starting geography', () => {
    const { specification, resources } = wilderness();
    resources.entityIds.clear();
    const geography: typeof generateGeography = () => {
      throw new Error('Unexpected geography call');
    };
    expect(() => generateIslandCandidates(specification, resources, [42], { geography })).toThrow(
      /missing entity base:foraging-spot/,
    );
    resources.entityIds.add('base:foraging-spot');
    specification.intent.requests[0].count.desired = { min: 2, max: 2 };
    expect(() => generateIslandCandidates(specification, resources, [42], { geography })).toThrow(
      /desired range inside its permitted range/,
    );
  });
});
