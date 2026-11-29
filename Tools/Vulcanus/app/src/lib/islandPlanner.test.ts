// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { generateIslandCandidates, validateIslandCandidate } from './islandPlanner';
import { wildernessExample } from './islandPlanningExample';
import { islandCandidateResourceSchema } from './islandPlanningModel';
import { generateGeography, tileIndex, walkingBlockers } from './islandGeography';
import { distance } from './islandConstraints';
import { islandPathNetwork } from './islandPathNetwork';
import { selectedIslandPathStyle } from './islandPathStyles';

function wilderness() {
  const { specification, definitions } = wildernessExample('base');
  const resources = {
    definitions,
    objectIds: new Set(['base:tree']),
    entityIds: new Set(['base:foraging-spot']),
  };
  return { specification, resources };
}

describe('gameplay-first island generation', () => {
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
    terrain[tileIndex(boat!, candidate.width)] = 1;
    const edited = validateIslandCandidate({ ...candidate, terrain, curated: true }, resources);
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
