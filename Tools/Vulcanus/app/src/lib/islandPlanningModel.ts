import { z } from 'zod';
import { RESOURCE_ID_PATTERN } from './resourceIds';
import { weightedChoices } from './weightedChoice';

const localId = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/);
const resourceId = z.string().regex(RESOURCE_ID_PATTERN);
const tile = z.strictObject({
  x: z.int().nonnegative().meta({
    title: 'X (tiles)',
    description:
      'Zero-based tile coordinate east from the southwest corner. Must be less than the map width.',
  }),
  y: z.int().nonnegative().meta({
    title: 'Y (tiles)',
    description:
      'Zero-based tile coordinate north from the southwest corner. Must be less than the map height.',
  }),
});
const tags = z.array(localId).meta({
  title: 'Tags',
  description:
    'Labels inherited by every request for this element. Constraints can target all placements with an exact tag.',
  'x-widget': 'tags',
});
const range = z.strictObject({
  min: z.number().nonnegative().meta({ title: 'Minimum', description: 'Inclusive lower bound.' }),
  max: z.number().nonnegative().meta({
    title: 'Maximum',
    description: 'Inclusive upper bound. Must be at least the minimum.',
  }),
});
const preference = z.strictObject({
  allowed: range.meta({
    title: 'Permitted range',
    description: 'Hard bounds. A candidate outside this range fails validation.',
  }),
  desired: range.optional().meta({
    title: 'Desired range',
    description:
      'Preferred bounds inside the permitted range. A candidate outside the desired range can still pass with a ranking penalty.',
  }),
  weight: z.number().nonnegative().max(1000).optional().meta({
    title: 'Preference weight',
    description:
      'Multiplier for the ranking penalty when a candidate misses the desired range. Defaults to 1.',
    'x-initial': 1,
  }),
});
const selector = z
  .union([
    z
      .strictObject({
        request: localId.meta({
          title: 'Request',
          description:
            'Local ID of a request in this archetype, such as landing. Matches all placements for that request.',
          'x-options': 'request',
        }),
      })
      .meta({ title: 'Specific request' }),
    z
      .strictObject({
        tag: localId.meta({
          title: 'Tag',
          description:
            'Exact tag inherited from an element definition or added by a request, such as tree.',
        }),
      })
      .meta({ title: 'Tag' }),
  ])
  .meta({
    title: 'Target',
    description: 'Select other placements by local request ID or by an exact tag.',
    'x-variant-label': 'Select by',
  });

const constraintId = localId.describe(
  'Local rule ID. Must be unique across the definition and request rules for this request.',
);
const pathStyle = z.enum(['shortest', 'scattered', 'deadEnds', 'winding']).meta({
  title: 'Style',
  description:
    'Paint the shortest links, leave seed-shaped gaps in the dirt, add a dead-end spur, or let dirt paths wind across the ground.',
});
const constraint = z
  .discriminatedUnion('kind', [
    z
      .strictObject({
        id: constraintId,
        kind: z.literal('density').describe('Measure placements per eligible tile anchor.'),
        bounds: preference.describe(
          'Placements divided by eligible tile anchors after terrain and planned clearances, before incidental scatter. Set quantity separately.',
        ),
      })
      .meta({ title: 'Density' }),
    z
      .strictObject({
        id: constraintId,
        kind: z
          .literal('distance')
          .describe('Check the nearest distinct target for each placement.'),
        target: selector,
        bounds: preference.describe(
          'Straight-line distance in tiles from each subject anchor to its nearest distinct target anchor.',
        ),
      })
      .meta({ title: 'Distance' }),
    z
      .strictObject({
        id: constraintId,
        kind: z.literal('separation').describe('Check every distinct subject and target pair.'),
        target: selector,
        bounds: preference.describe(
          'Straight-line distance in tiles for every distinct subject and target anchor pair. Use the minimum to keep pines apart.',
        ),
      })
      .meta({ title: 'Separation' }),
    z
      .strictObject({
        id: constraintId,
        kind: z
          .literal('avoid')
          .describe(
            'Keep each subject footprint or anchor clear of target footprints, clearance and corridors.',
          ),
        target: selector,
      })
      .meta({ title: 'Avoid overlap' }),
    z
      .strictObject({
        id: constraintId,
        kind: z
          .literal('reachable')
          .describe(
            'Require a walkable route from a distinct target to each subject after obstacles are placed. Wilderness Island uses this to make forage accessible from the landing.',
          ),
        target: selector,
        hopRange: z
          .strictObject({
            min: z
              .int()
              .nonnegative()
              .describe('Minimum length in walking tiles of each network link.'),
            max: z
              .int()
              .nonnegative()
              .describe('Maximum length in walking tiles of each network link.'),
          })
          .optional()
          .meta({
            title: 'Network hop range (tiles)',
            description:
              'Allow connections through other placements of this request. Each link must fit the range of walking tiles on the finished island.',
          }),
      })
      .meta({ title: 'Reachable from' }),
    z
      .strictObject({
        id: constraintId,
        kind: z
          .literal('visibility')
          .describe(
            'Deferred camera check. A placed subject produces an incomplete candidate that cannot be curated.',
          ),
      })
      .meta({ title: 'Visibility' }),
  ])
  .meta({ 'x-variant-label': 'Rule' });
const constraints = z.array(constraint).optional();

const population = z
  .strictObject({
    kind: z
      .literal('population')
      .describe(
        'Place one or more instances such as pines or forage sites. The request chooses how they are distributed.',
      ),
    footprint: z.int().min(0).max(4).meta({
      title: 'Footprint',
      description:
        'Occupied tiles around each anchor. Zero leaves the anchor reserved without an occupied footprint, one occupies the anchor, and larger values use a square of radius footprint minus one.',
      'x-initial': 1,
    }),
    clearance: z.int().min(0).max(4).meta({
      title: 'Clearance (tiles)',
      description:
        'Square radius around the anchor that reserves space from incidental placements.',
    }),
    blocksWalking: z.boolean().meta({
      title: 'Blocks walking',
      description:
        'Exclude the occupied footprint from walkable tiles. Wilderness Island enables this for pines and leaves its forage site walkable.',
    }),
    asset: z
      .strictObject({
        kind: z.enum(['object', 'entity']).meta({
          title: 'Resource type',
          description:
            'Catalog to resolve the resource in. Wilderness Island uses an object for its pine and an entity for its forage site.',
        }),
        id: resourceId.meta({
          title: 'Project resource',
          description:
            'Namespaced ID of an existing resource in the chosen catalog, such as base:tree or base:foraging-spot.',
          'x-options': 'asset',
        }),
      })
      .optional()
      .meta({
        title: 'Project resource',
        description:
          'Optional authored object or entity associated with the placement. An element can still reserve space in the planner preview without an asset.',
      }),
  })
  .meta({ title: 'Population' });
const schemaPath = z
  .string()
  .optional()
  .describe('JSON Schema reference for tools that open this resource file.');
const authoredResourceId = resourceId.describe(
  'Stable namespaced resource ID. Other resources use this ID to refer to this resource.',
);
export const islandElementSchema = z.strictObject({
  $schema: schemaPath,
  id: authoredResourceId,
  name: z.string().min(1).meta({
    title: 'Name',
    description: 'Display name in Island Elements and the element picker, such as Foraging spot.',
  }),
  tags,
  placement: z
    .discriminatedUnion('kind', [
      population,
      z
        .strictObject({
          kind: z
            .literal('beach')
            .describe('Provides boat access and a land-side endpoint for the arrival route.'),
        })
        .meta({ title: 'Beach landing' }),
      z
        .strictObject({
          kind: z
            .literal('trail')
            .describe('Creates a dirt corridor between two requests with land access.'),
        })
        .meta({ title: 'Trail' }),
    ])
    .meta({
      title: 'Placement',
      description:
        'Placement module used by every request for this element. Population definitions also supply physical placement properties.',
      'x-variant-label': 'Placement type',
    }),
  constraints: constraints.meta({
    title: 'Constraints',
    description:
      'Rules inherited by every request for this element. Reserve archetype-specific relationships, such as reaching forage from its landing, for the request.',
    'x-item': 'constraint',
  }),
});

const distribution = z
  .discriminatedUnion('kind', [
    z
      .strictObject({
        kind: z
          .literal('site')
          .describe(
            'Plan sites before terrain generation. Reachability applies to every site. A trail referring to this request uses its first site as the endpoint.',
          ),
      })
      .meta({ title: 'Planned site' }),
    z
      .strictObject({
        kind: z
          .literal('fixed')
          .describe('Reserve one site at explicit tile coordinates before terrain generation.'),
        at: tile.meta({
          title: 'Fixed coordinates',
          description:
            'Exact anchor tile for the site. Leave room for the definition’s footprint and clearance inside the map.',
        }),
      })
      .meta({ title: 'Fixed tile' }),
    z
      .strictObject({
        kind: z
          .literal('random')
          .describe(
            'Scatter instances over eligible land in seeded random order, as Wilderness Island does for loose stones.',
          ),
      })
      .meta({ title: 'Random scatter' }),
    z
      .strictObject({
        kind: z
          .literal('clustered')
          .describe(
            'Scatter around up to three seeded centers, as Wilderness Island does for its pine stands.',
          ),
        radius: z.int().positive().max(32).meta({
          title: 'Cluster radius (tiles)',
          description:
            'Maximum straight-line distance in tiles from a cluster center to an anchor. Smaller radii concentrate placements into less space.',
          'x-initial': 6,
        }),
      })
      .meta({ title: 'Clustered' }),
  ])
  .meta({
    title: 'Distribution',
    description:
      'Choose a planned destination before terrain generation or scatter incidental scenery once eligible land is known.',
    'x-variant-label': 'Distribution type',
  });
const request = z.strictObject({
  id: localId.describe(
    'Unique local ID within the archetype. Use it in trail endpoints and constraint targets, such as landing or forage.',
  ),
  definition: resourceId.meta({
    title: 'Element definition',
    description:
      'Namespaced ID of an existing Island Element. It supplies the placement kind, inherited tags and inherited constraints.',
    'x-options': 'definition',
  }),
  tags: tags.optional().meta({
    title: 'Tags',
    description:
      'Extra tags for placements from this request. These are merged with the element definition’s tags.',
    'x-widget': 'tags',
  }),
  count: preference.meta({
    title: 'Quantity',
    description:
      'Whole-number instance bounds. Each beach, trail or fixed tile request supports one instance. Planned sites and scatter support up to 512 placements per request. Wilderness Island allows zero or one dirt trail while preferring one.',
    'x-initial': { allowed: { min: 1, max: 1 } },
  }),
  placement: z
    .discriminatedUnion('kind', [
      z
        .strictObject({
          kind: z
            .literal('beach')
            .describe('Plan an arrival with adjacent walkable land and navigable water.'),
          facing: z.enum(['south', 'west', 'north', 'east']).optional().meta({
            title: 'Facing',
            description:
              'Direction from land access toward the boat. Omit to let the seed pick a direction.',
          }),
          landAccess: tile.optional().meta({
            title: 'Fixed land access',
            description:
              'Pin the first walkable tile beside the boat. Leave room for the landing width and approach in the facing direction. Omit to let the planner pick the anchor.',
          }),
          width: z.int().min(1).max(9).meta({
            title: 'Beach width (tiles)',
            description:
              'Width of the landing and the reserved water approach measured across the facing direction.',
            'x-initial': 3,
          }),
          approach: z.int().min(1).max(12).meta({
            title: 'Boat approach (tiles)',
            description:
              'Length of the reserved water corridor extending from land access, in tiles. The boat’s route must reach open water.',
            'x-initial': 5,
          }),
        })
        .meta({ title: 'Beach landing' }),
      z
        .strictObject({
          kind: z
            .literal('trail')
            .describe('Reserve a walkable dirt corridor between two land-access endpoints.'),
          from: localId.meta({
            title: 'From request',
            description:
              'Local ID of the request to start from, such as landing. For a planned site request with several sites, uses the first.',
            'x-options': 'endpoint',
          }),
          to: localId.meta({
            title: 'To request',
            description:
              'Local ID of a different request to connect to, such as forage. For a planned site request with several sites, uses the first.',
            'x-options': 'endpoint',
          }),
          width: z.int().min(1).max(5).meta({
            title: 'Trail width (tiles)',
            description: 'Width in tiles of the dirt corridor reserved along the route.',
          }),
        })
        .meta({ title: 'Trail' }),
      z
        .strictObject({
          kind: z
            .literal('population')
            .describe(
              'Place instances with the footprint, clearance and walking behavior from the element definition.',
            ),
          distribution,
        })
        .meta({ title: 'Population' }),
    ])
    .meta({
      title: 'Placement',
      description:
        'Parameters for this request. The placement kind must match the referenced element definition.',
      'x-variant-label': 'Placement type',
      'x-kind-from': 'definition',
    }),
  constraints: constraints.meta({
    title: 'Constraints',
    description:
      'Rules for this request, added to the definition’s rules. Rule IDs must be unique across both lists.',
    'x-item': 'constraint',
  }),
});
export const islandIntentSchema = z
  .strictObject({
    width: z.int().min(24).max(96).meta({
      title: 'Width (tiles)',
      description:
        'East-west size of the planning grid, including sea. Wilderness Island uses 48 tiles.',
    }),
    height: z.int().min(24).max(96).meta({
      title: 'Height (tiles)',
      description:
        'South-north size of the planning grid, including sea. Wilderness Island uses 36 tiles.',
    }),
    pathStyles: weightedChoices(pathStyle).optional().meta({
      title: 'Trail generation',
      description: 'Pick one weighted option per seed to shape the dirt paths on the map.',
      'x-item': 'path style',
      'x-item-label': 'option',
    }),
    requests: z.array(request).min(1).max(32).meta({
      title: 'Requests',
      description:
        'Elements and gameplay relationships to satisfy during generation. Use quantity to require a landing when the archetype calls for boat arrival.',
      'x-item': 'request',
    }),
  })
  .meta({
    title: 'Island concept',
    description:
      'Describe the playable island in terms of its bounds, destinations, connections and scenery. Generation builds geography around those requirements.',
  });
const metadata = {
  $schema: z.string().optional(),
  id: resourceId,
  name: z.string().min(1).meta({ title: 'Name' }),
};
export const islandSpecificationSchema = z.strictObject({
  $schema: schemaPath,
  id: authoredResourceId,
  name: metadata.name.describe(
    'Display name in Island Archetypes, document tabs and the candidate generator.',
  ),
  intent: islandIntentSchema,
});

export type IslandIntent = z.infer<typeof islandIntentSchema>;
export type IslandElementDefinition = z.infer<typeof islandElementSchema>;
export type ElementRequest = z.infer<typeof request>;
export type Constraint = z.infer<typeof constraint>;
export type ConstraintTarget = z.infer<typeof selector>;
export type IslandPathStyle = z.infer<typeof pathStyle>;
export type Preference = z.infer<typeof preference>;
export type Tile = z.infer<typeof tile>;

export const islandPlacementGeometry = {
  population: 'point',
  beach: 'area',
  trail: 'line',
} as const;

const instance = z.strictObject({
  id: z.string(),
  request: localId,
  definition: resourceId,
  tags,
  anchor: tile,
  geometry: z.enum(['point', 'area', 'line']),
  footprint: z.array(tile),
  clearance: z.array(tile),
  corridor: z.array(tile),
  centerline: z.array(tile).optional(),
  boat: tile.optional(),
  blocksWalking: z.boolean(),
});

const diagnostic = z.strictObject({
  id: z.string(),
  request: localId,
  target: z.string().optional(),
  outcome: z.enum(['satisfied', 'relaxed', 'violated', 'deferred']),
  message: z.string(),
  allowed: range.optional(),
  desired: range.optional(),
  actual: z.number().optional(),
  penalty: z.number().nonnegative(),
});
const provenance = z.strictObject({
  seed: z.int().min(0).max(4294967295),
  revision: z.literal(1),
  budget: z.int().positive().max(32),
  specification: islandSpecificationSchema,
  definitions: z.array(islandElementSchema),
});
const geographyRequirement = z.strictObject({
  request: localId,
  land: z.array(tile),
  water: z.array(tile),
  dirt: z.array(tile),
});
export const islandCandidateSchema = z
  .strictObject({
    provenance,
    attempt: z.int().nonnegative(),
    width: z.int().positive(),
    height: z.int().positive(),
    terrain: z.array(z.union([z.literal(0), z.literal(1), z.literal(2)])),
    requirements: z.array(geographyRequirement),
    instances: z.array(instance),
    diagnostics: z.array(diagnostic),
    status: z.enum(['valid', 'invalid', 'incomplete']),
    penalty: z.number().nonnegative(),
    curated: z.boolean(),
  })
  .superRefine((candidate, ctx) => {
    const { width, height, terrain, provenance, instances, diagnostics, curated, status } =
      candidate;
    const expected = diagnostics.some(({ outcome }) => outcome === 'violated')
      ? 'invalid'
      : diagnostics.some(({ outcome }) => outcome === 'deferred')
        ? 'incomplete'
        : 'valid';
    const issue = (field: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [field], message });
    if (
      width !== provenance.specification.intent.width ||
      height !== provenance.specification.intent.height ||
      terrain.length !== width * height
    )
      issue('terrain', 'Baked grid must match the specification bounds.');
    if (candidate.attempt >= provenance.budget)
      issue('attempt', 'Attempt exceeds the recorded budget.');
    if (!diagnostics.length || status !== expected || (curated && status !== 'valid'))
      issue('status', 'Curation requires a valid planner report.');
    if (new Set(instances.map(({ id }) => id)).size !== instances.length)
      issue('instances', 'Candidate instance IDs must be unique.');
    const definitions = new Map(
      provenance.definitions.map((definition) => [definition.id, definition]),
    );
    const requests = new Map(
      provenance.specification.intent.requests.map((request) => [request.id, request]),
    );
    if (
      instances.some((entry) => {
        const definition = definitions.get(entry.definition);
        return (
          !definition ||
          requests.get(entry.request)?.definition !== definition.id ||
          islandPlacementGeometry[definition.placement.kind] !== entry.geometry
        );
      })
    )
      issue('instances', 'Each placement must match its recorded request and element definition.');
    for (const { anchor, boat, footprint, clearance, corridor, centerline } of instances) {
      if (
        [
          anchor,
          ...(boat ? [boat] : []),
          ...footprint,
          ...clearance,
          ...corridor,
          ...(centerline ?? []),
        ].some(({ x, y }) => x >= width || y >= height)
      ) {
        issue('instances', 'Candidate geometry extends outside the terrain grid.');
        break;
      }
    }
    if (
      candidate.requirements.some(({ land, water, dirt }) =>
        [...land, ...water, ...dirt].some(({ x, y }) => x >= width || y >= height),
      )
    )
      issue('requirements', 'Geography requirements extend outside the grid.');
  });

export const islandCandidateResourceSchema = z.strictObject({
  ...metadata,
  candidate: islandCandidateSchema,
});

export type IslandCandidate = z.infer<typeof islandCandidateSchema>;
export type IslandCandidateResource = z.infer<typeof islandCandidateResourceSchema>;
export type IslandSpecification = z.infer<typeof islandSpecificationSchema>;
export type IslandInstance = z.infer<typeof instance>;
export type IslandDiagnostic = z.infer<typeof diagnostic>;
