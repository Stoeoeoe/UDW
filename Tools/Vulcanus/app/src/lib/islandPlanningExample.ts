import type { IslandElementDefinition, IslandSpecification } from './islandPlanningModel';

export function wildernessExample(namespace: string) {
  const ref = (name: string) => `${namespace}:wilderness-${name}`;
  const population = (blocksWalking: boolean) => ({
    kind: 'population' as const,
    footprint: blocksWalking ? 1 : 0,
    clearance: 0,
    blocksWalking,
  });
  const definitions: IslandElementDefinition[] = [
    { id: ref('beach'), name: 'Beach landing', tags: ['landing'], placement: { kind: 'beach' } },
    { id: ref('trail'), name: 'Dirt trail', tags: ['trail'], placement: { kind: 'trail' } },
    {
      id: ref('pine'),
      name: 'Wild pine',
      tags: ['tree'],
      placement: {
        ...population(true),
        asset: { kind: 'object', id: 'base:tree' },
      },
    },
    { id: ref('stone'), name: 'Loose stone', tags: ['stone'], placement: population(true) },
    { id: ref('bush'), name: 'Wild bush', tags: ['bush'], placement: population(true) },
    {
      id: ref('forage'),
      name: 'Foraging spot',
      tags: ['forage'],
      placement: {
        ...population(false),
        asset: { kind: 'entity', id: 'base:foraging-spot' },
      },
    },
  ];
  const count = (min: number, desired = min, max = desired) => ({
    allowed: { min, max },
    desired: { min: desired, max },
  });
  const specification: IslandSpecification = {
    id: ref('island'),
    name: 'Wilderness Island',
    intent: {
      width: 48,
      height: 36,
      geography: {
        climate: 'temperate',
        relief: 3,
        shoreRise: 1.4,
        minimumPlateau: 16,
        beachWidth: { min: 2, max: 6 },
        sandyLowland: false,
      },
      pathStyles: [
        { option: 'shortest', weight: 4 },
        { option: 'scattered', weight: 3 },
        { option: 'deadEnds', weight: 3 },
      ],
      requests: [
        {
          id: 'landing',
          definition: ref('beach'),
          count: count(1),
          placement: { kind: 'beach', facing: 'south', width: 3, approach: 5 },
        },
        {
          id: 'forage',
          definition: ref('forage'),
          count: count(3, 3, 6),
          placement: {
            kind: 'population',
            distribution: { kind: 'site' },
            preferredGround: 'grass',
          },
          constraints: [
            {
              id: 'walk-from-beach',
              kind: 'reachable',
              target: { request: 'landing' },
              hopRange: { min: 0, max: 18 },
            },
          ],
        },
        {
          id: 'trail',
          definition: ref('trail'),
          count: count(0, 1),
          placement: { kind: 'trail', from: 'landing', to: 'forage', width: 2 },
        },
        {
          id: 'trees',
          definition: ref('pine'),
          count: count(12, 18, 22),
          placement: {
            kind: 'population',
            distribution: { kind: 'clustered', radius: 7 },
            preferredGround: 'grass',
          },
          constraints: [
            {
              id: 'pine-spacing',
              kind: 'separation',
              target: { tag: 'tree' },
              bounds: { desired: { min: 3, max: 100 }, allowed: { min: 2, max: 100 } },
            },
          ],
        },
        {
          id: 'stones',
          definition: ref('stone'),
          count: count(6, 9, 12),
          placement: { kind: 'population', distribution: { kind: 'random' } },
        },
        {
          id: 'bushes',
          definition: ref('bush'),
          count: count(8, 12, 16),
          placement: { kind: 'population', distribution: { kind: 'clustered', radius: 6 } },
        },
      ],
    },
  };
  return { definitions, specification };
}
