import { z } from 'zod';
import { RESOURCE_ID_PATTERN } from './resourceIds';
import { weightedChoices } from './weightedChoice';
import { islandTrailGraphSchema } from './islandTrailGraphSchema';
import { islandGenerationGraphSchema } from './islandGenerationGraph';
import { CELLS_PER_TILE } from './groundWeights';
import { MAX_ROCK_HEIGHT } from './rockHeights';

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
const roadWidth = z.int().min(1).max(5).meta({
  title: 'Width (tiles)',
  description: 'Width of the walkable corridor reserved for this road.',
});
const roadRouting = z.enum(['shortest', 'winding']).meta({
  title: 'Routing',
  description: 'Shortest favors direct routes. Winding follows a seeded cost field.',
});
const roadCoverage = z.number().min(0).max(1).meta({
  title: 'Surface coverage',
  description: 'How much of the road to paint. Lower values create gaps and 1 paints continuously.',
});
const roadBend = z.number().min(0).max(1).meta({
  title: 'Bend',
  description:
    'How much the road curves. 0 keeps straight runs with small rounded corners; higher values widen the curves at corners and let straight stretches wander gently.',
});
const roadLook = z.enum(['worn', 'patchy']).meta({
  title: 'Look',
  description:
    'Worn path: a solid trodden surface with soft edges. Patchy trail: broken into irregular patches, subdued towards the ground, for faint wilderness trails.',
});
const roadStyle = z.strictObject({
  terrain: localId.meta({
    title: 'Terrain type',
    description: 'Preferred terrain name in the destination tileset, such as dirt or stone_road.',
  }),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).meta({
    title: 'Preview color',
    description: 'Six-digit hex color used to identify this road in the archetype preview.',
  }),
  width: roadWidth,
  routing: roadRouting,
  coverage: roadCoverage,
  bend: roadBend,
  look: roadLook,
}).meta({ title: 'Road style' });
export type RoadStyle = z.infer<typeof roadStyle>;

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
            .describe('Creates a road network between requests with land access.'),
          roadStyle: roadStyle.optional(),
        })
        .meta({ title: 'Trail' }),
      z
        .strictObject({
          kind: z
            .literal('pond')
            .describe('Places a freshwater pond on flat ground, which refills watering cans.'),
          waterType: z.string().trim().min(1).meta({
            title: 'Water profile',
            description: 'Name of the game’s water profile the pond is drawn with, such as Lake_1.',
            'x-initial': 'Lake_1',
          }),
          bankProfile: z.string().trim().min(1).optional().meta({
            title: 'Bank profile',
            description: 'Name of the game’s bank profile drawn around the pond, such as River_1. Omit for no bank.',
          }),
        })
        .meta({ title: 'Pond' }),
      z
        .strictObject({
          kind: z
            .literal('building')
            .describe('Places a building on level ground, with a trail endpoint before its door.'),
          building: resourceId.meta({
            title: 'Building',
            description:
              'Namespaced ID of a building with a massing and no interior map, such as base:fishers-cottage.',
            'x-options': 'building',
          }),
        })
        .meta({ title: 'Building' }),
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

const siteScenery = z.array(z.strictObject({
  object: resourceId.meta({ title: 'Map object', 'x-options': 'scenery-object' }),
  east: z.number().meta({ title: 'East offset (tiles)' }),
  north: z.number().meta({ title: 'North offset (tiles)' }),
})).optional().meta({
  title: 'Scenery around the first site',
  'x-item': 'scenery object',
  'x-item-label': 'object',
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
        scenery: siteScenery,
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
const roadConnection = z.strictObject({
  from: localId,
  to: localId,
  id: localId.optional(),
  style: authoredResourceId.optional(),
  position: z.strictObject({ x: z.number(), y: z.number() }).optional(),
  width: roadWidth.optional(),
  routing: roadRouting.optional(),
  coverage: roadCoverage.optional(),
  bend: roadBend.optional(),
});
const roadNetworkSchema = z.strictObject({
  anchors: z
    .array(
      z.strictObject({
        id: localId,
        request: localId,
        site: z.int().min(0).max(511),
        kind: z.literal('hub').optional(),
        label: z.string().trim().min(1).optional(),
        position: z.strictObject({ x: z.number(), y: z.number() }).optional(),
      }),
    )
    .min(2)
    .max(64),
  connections: z.array(roadConnection).max(128),
});
export type RoadNetwork = z.infer<typeof roadNetworkSchema>;
export type RoadConnection = z.infer<typeof roadConnection>;

const pondSize = z.int().min(2).max(10);
export const islandRequestSchema = z.strictObject({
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
          branches: z
            .array(localId.meta({ 'x-options': 'endpoint' }))
            .min(1)
            .max(30)
            .optional()
            .meta({
              title: 'Additional destinations',
              description:
                'Other planned sites or beach landings connected to the same dirt trail.',
              'x-item': 'destination',
            }),
          roadNetwork: roadNetworkSchema.optional().meta({ 'x-editor': 'graph' }),
          width: z.int().min(1).max(5).meta({
            title: 'Trail width (tiles)',
            description: 'Width in tiles of the dirt corridor reserved along the route.',
          }),
        })
        .meta({ title: 'Trail' }),
      z
        .strictObject({
          kind: z
            .literal('pond')
            .describe('Plan one freshwater pond on ground the island levels for it, clear of sites and paths.'),
          size: z
            .strictObject({
              min: pondSize.meta({ title: 'Smallest' }),
              max: pondSize.meta({ title: 'Largest' }),
            })
            .refine(({ min, max }) => min <= max, {
              message: 'The smallest pond cannot be larger than the largest.',
            })
            .meta({
              title: 'Size (tiles across)',
              description: 'How many tiles across the pond is, picked by the seed between these sizes.',
              'x-initial': { min: 3, max: 5 },
            }),
        })
        .meta({ title: 'Pond' }),
      z
        .strictObject({
          kind: z
            .literal('building')
            .describe(
              'Plan one building from the element definition on ground the island levels for it, keeping the tile before its door clear as a trail endpoint.',
            ),
        })
        .meta({ title: 'Building' }),
      z
        .strictObject({
          kind: z
            .literal('population')
            .describe(
              'Place instances with the footprint, clearance and walking behavior from the element definition.',
            ),
          distribution,
          preferredGround: z.enum(['grass', 'dry-grass', 'sand', 'rock']).optional().meta({
            title: 'Preferred ground',
            description:
              'Favor this ground cover without dropping required placements or walking access. Requires Geography on the archetype.',
          }),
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
const beachWidth = z.int().min(0).max(16);
const islandGeographySettings = z.strictObject({
  climate: z.enum(['temperate', 'dry']).meta({
    title: 'Climate',
    description: 'Dry climates expand the dry grass patches. Temperate climates favor green grass.',
  }),
  relief: z.int().min(0).max(16).meta({
    title: 'Maximum elevation',
    description: 'Highest permitted land elevation above the sea in tile-height levels.',
  }),
  shoreRise: z.number().min(0.25).max(3).meta({
    title: 'Shoreline steepness',
    description:
      'How quickly unprotected land rises near the water. The landing and required walking corridors keep gentle slopes.',
  }),
  minimumPlateau: z.int().min(0).max(400).meta({
    title: 'Smallest plateau (tiles)',
    description:
      'Raised or sunken land smaller than this merges into the level around it, and one-tile strips and notches are evened out, so the land forms broad terraces. 0 keeps the raw relief.',
  }),
  beachWidth: z
    .strictObject({
      min: beachWidth.meta({ title: 'Narrowest' }),
      max: beachWidth.meta({ title: 'Widest' }),
    })
    .refine(({ min, max }) => min <= max, {
      message: 'The narrowest beach cannot be wider than the widest.',
    })
    .meta({
      title: 'Beach width (tiles)',
      description:
        'How far sand reaches inland from the water over land at sea level, varying along the coast between these widths. Shore cliffs have no beach.',
    }),
  sandyLowland: z.boolean().meta({
    title: 'Sand on all land at sea level',
    description:
      'On, every tile at sea level is sand, so grass starts on the first raised level. Off, sand reaches inland only as far as the beach width and grass grows behind it.',
  }),
});

export const defaultIslandGeography = {
  climate: 'temperate',
  relief: 3,
  shoreRise: 1.4,
  minimumPlateau: 16,
  beachWidth: { min: 2, max: 6 },
  sandyLowland: false,
} as const;

const ridgeLength = z.int().min(20).max(80);
const landformBase = {
  id: localId.meta({ 'x-editor': 'graph' }),
  position: z.strictObject({ x: z.number(), y: z.number() }).optional().meta({ 'x-editor': 'graph' }),
  name: z.string().trim().min(1).meta({
    description: 'Name shown on the main archetype graph and in the planner report.',
  }),
  enabled: z.boolean().meta({
    description: 'Toggle this landform and regenerate with the same seed to compare its effect.',
  }),
};
const ridgeLandformSchema = z.strictObject({
  ...landformBase,
  kind: z.literal('ridge').meta({ 'x-editor': 'graph' }),
  area: z.enum(['north', 'south', 'east', 'west', 'center']).meta({
    title: 'Area',
    description: 'Approximate part of the island where the seeded ridge runs.',
  }),
  length: z.strictObject({
    min: ridgeLength.meta({ title: 'Minimum' }),
    max: ridgeLength.meta({ title: 'Maximum' }),
  }).meta({
    title: 'Length (% of map)',
    description: 'Seeded length along the ridge, as a percentage of the map.',
  }),
  height: z.int().min(1).max(16).meta({
    title: 'Preferred crest height',
    description: 'Target elevation in tile-height levels. Protected access can reduce the crest.',
  }),
  steepness: z.number().min(0.5).max(3).meta({
    title: 'Flank steepness',
    description: 'Higher values concentrate the climb around the ridge crest.',
  }),
}).meta({ title: 'Ridge' });

const rockVegetationMode = z.enum(['natural', 'bare', 'lush']).meta({
  title: 'Vegetation',
  description: 'Natural uses the rock type’s own plants and scrub. Bare clears them; Lush forces full growth.',
});

const rockMassLandformSchema = z.strictObject({
  ...landformBase,
  kind: z.literal('rockMass').meta({ 'x-editor': 'graph' }),
  area: z.enum(['north', 'south', 'east', 'west', 'center']).meta({
    title: 'Area',
    description: 'Approximate part of the island where the painted rock formation rises.',
  }),
  length: z.strictObject({
    min: ridgeLength.meta({ title: 'Minimum' }),
    max: ridgeLength.meta({ title: 'Maximum' }),
  }).meta({
    title: 'Length (% of map)',
    description: 'Seeded length along the formation, as a percentage of the map.',
  }),
  rockTypeId: resourceId.meta({
    title: 'Rock type',
    description: 'Rock type from the project terrain palette, such as base:limestone.',
    'x-options': 'rock-type',
  }),
  height: z.number().min(0.5).max(16).meta({
    title: 'Rock height (levels)',
    description: 'Height added above the ground in tile-height levels.',
  }),
  steepness: z.number().min(0.5).max(3).meta({
    title: 'Flank steepness',
    description: 'Higher values concentrate height near the crest for steeper rock walls.',
  }),
  vegetation: rockVegetationMode.default('natural'),
}).meta({ title: 'Rock formation' });

const rockPieceShapeSchema = z.enum(['stack', 'spire', 'boulder']).meta({
  title: 'Shape',
  description: 'Procedural silhouette: sea stack, tapered spire, or rounded boulder.',
});
const rockPieceZoneSchema = z.enum(['sea', 'coast', 'land', 'anywhere']).meta({
  title: 'Placement zone',
  description: 'Sea places stacks in water, Coast hugs the shoreline, Land stays on open ground, Anywhere covers both.',
});
const rockPieceCount = z.int().min(0).max(48);
const rockPieceRadiusBound = z.number().min(0.3).max(6);
const rockPieceHeightBound = z.number().min(0.5).max(12);

const rockPiecesLandformSchema = z.strictObject({
  ...landformBase,
  kind: z.literal('rockPieces').meta({ 'x-editor': 'graph' }),
  zone: rockPieceZoneSchema,
  shape: rockPieceShapeSchema,
  rockTypeId: resourceId.meta({
    title: 'Rock type',
    description: 'Rock type from the project terrain palette, such as base:sea-boulder.',
    'x-options': 'rock-type',
  }),
  count: z.strictObject({
    min: rockPieceCount.meta({ title: 'Minimum' }),
    max: rockPieceCount.meta({ title: 'Maximum' }),
  }).meta({
    title: 'Count',
    description: 'Seeded number of individual rock pieces to attempt placing.',
  }),
  radius: z.strictObject({
    min: rockPieceRadiusBound.meta({ title: 'Smallest' }),
    max: rockPieceRadiusBound.meta({ title: 'Largest' }),
  }).meta({
    title: 'Radius (tiles)',
    description: 'Base radius range for each rock piece.',
  }),
  height: z.strictObject({
    min: rockPieceHeightBound.meta({ title: 'Shortest' }),
    max: rockPieceHeightBound.meta({ title: 'Tallest' }),
  }).meta({
    title: 'Height (tiles)',
    description: 'Height range above each rock piece’s base.',
  }),
  minSpacing: z.number().min(0.5).max(24).meta({
    title: 'Minimum spacing (tiles)',
    description: 'Minimum center-to-center distance between rock pieces.',
  }),
}).meta({ title: 'Rock pieces' });

export const islandLandformSchema = z.discriminatedUnion('kind', [
  ridgeLandformSchema,
  rockMassLandformSchema,
  rockPiecesLandformSchema,
]);
export type IslandLandform = z.infer<typeof islandLandformSchema>;
export type IslandRidgeLandform = z.infer<typeof ridgeLandformSchema>;
export type IslandRockMassLandform = z.infer<typeof rockMassLandformSchema>;
export type IslandRockPiecesLandform = z.infer<typeof rockPiecesLandformSchema>;

const islandSurfaceOverride = localId.meta({
  description: 'Map terrain ID from the project terrain palette (e.g. ash-sand, scorched-grass, basalt).',
});
const islandSurfacePaletteSchema = z.strictObject({
  sand: islandSurfaceOverride.optional().meta({ title: 'Sand surface' }),
  grass: islandSurfaceOverride.optional().meta({ title: 'Grass surface' }),
  'dry-grass': islandSurfaceOverride.optional().meta({ title: 'Dry grass surface' }),
  rock: islandSurfaceOverride.optional().meta({ title: 'Rock surface' }),
  dirt: islandSurfaceOverride.optional().meta({ title: 'Road / dirt surface' }),
}).meta({
  title: 'Surface palette',
  description: 'Optional map terrain ID overrides from terrain.terrainpalette for this island archetype (e.g. ash-sand, scorched-grass, basalt).',
});
export type IslandSurfacePalette = z.infer<typeof islandSurfacePaletteSchema>;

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
    geography: islandGeographySettings.optional().meta({
      title: 'Geography',
      'x-initial': defaultIslandGeography,
    }),
    biome: resourceId.optional().meta({
      title: 'Biome',
      description: 'Optional biome preset ID (biomes/*.biome.json) supplying default climate, surfacePalette, cliffRockType, atmosphereIds, oceanProfile, and music.',
    }),
    surfacePalette: islandSurfacePaletteSchema.optional(),
    cliffRockType: resourceId.optional().meta({
      title: 'Cliff rock type',
      description: 'Optional rock type override for this island’s cliff walls (defaults to the terrain palette’s cliff rock type).',
      'x-options': 'rock-type',
    }),
    atmosphereIds: z.array(resourceId).optional().meta({
      title: 'Atmospheres',
      description: 'Optional ambient atmosphere preset IDs active on this island.',
    }),
    oceanProfile: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/).optional().meta({
      title: 'Ocean profile',
      description: 'Optional WaterProfile asset name in Assets/Content/Water for this island’s sea (defaults to the terrain style’s sea profile).',
    }),
    musicCue: resourceId.optional().meta({
      title: 'Music cue',
      description: 'Optional namespaced Apollo music cue ID (e.g. base:hades-descent). Requires musicPreset.',
    }),
    musicPreset: localId.optional().meta({
      title: 'Music preset',
      description: 'Optional mix preset ID on the music cue (e.g. full, drone, dread). Requires musicCue.',
    }),
    landforms: z.array(islandLandformSchema).optional().meta({ 'x-editor': 'graph' }),
    pathStyles: weightedChoices(pathStyle).optional().meta({
      title: 'Trail generation',
      description: 'Pick one weighted option per seed to shape the dirt paths on the map.',
      'x-item': 'path style',
      'x-item-label': 'option',
      'x-hidden-when': 'trailGraph',
    }),
    trailGraph: islandTrailGraphSchema.optional().meta({ 'x-editor': 'graph' }),
    generationGraph: islandGenerationGraphSchema.optional().meta({ 'x-editor': 'graph' }),
    featurePositions: z
      .record(localId, z.strictObject({ x: z.number(), y: z.number() }))
      .optional()
      .meta({ 'x-editor': 'graph' }),
    requests: z.array(islandRequestSchema).min(1).max(32).meta({
      title: 'Requests',
      description:
        'Elements and gameplay relationships to satisfy during generation. Use quantity to require a landing when the archetype calls for boat arrival.',
      'x-item': 'request',
    }),
  })
  .superRefine(({ geography, generationGraph, landforms, requests, musicCue, musicPreset }, context) => {
    if (Boolean(musicCue) !== Boolean(musicPreset)) {
      context.addIssue({
        code: 'custom',
        path: [musicCue ? 'musicPreset' : 'musicCue'],
        message: 'musicCue and musicPreset must be specified together.',
      });
    }
    const landformIds = new Set<string>();
    landforms?.forEach((landform, i) => {
      const issue = (field: string, message: string) =>
        context.addIssue({ code: 'custom', path: ['landforms', i, field], message });
      if (landformIds.has(landform.id)) issue('id', 'Landform IDs must be unique.');
      landformIds.add(landform.id);
      if (landform.kind === 'ridge') {
        if (landform.length.min > landform.length.max)
          issue('length', 'Minimum ridge length must fit within its maximum.');
        if (landform.enabled && (!geography || landform.height > geography.relief))
          issue('height', 'An enabled ridge needs Geography with a maximum elevation at least as high as its crest.');
      } else if (landform.kind === 'rockMass') {
        if (landform.length.min > landform.length.max)
          issue('length', 'Minimum rock formation length must fit within its maximum.');
        if (landform.enabled && !geography)
          issue('enabled', 'An enabled rock formation needs Geography.');
      } else {
        if (landform.count.min > landform.count.max)
          issue('count', 'Minimum rock piece count must fit within its maximum.');
        if (landform.radius.min > landform.radius.max)
          issue('radius', 'Smallest rock piece radius must fit within the largest.');
        if (landform.height.min > landform.height.max)
          issue('height', 'Shortest rock piece height must fit within the tallest.');
        if (landform.enabled && !geography)
          issue('enabled', 'Enabled rock pieces need Geography.');
      }
    });
    if (!geography) {
      requests.forEach(({ placement }, i) => {
        if (placement.kind === 'population' && placement.preferredGround)
          context.addIssue({
            code: 'custom',
            path: ['requests', i, 'placement', 'preferredGround'],
            message: 'Preferred ground requires Geography.',
          });
      });
    }
    const requestIds = new Set(requests.map(({ id }) => id));
    requests.forEach(({ placement }, i) => {
      if (placement.kind !== 'trail') return;
      const used = new Set<string>();
      const endpoints = [
        { id: placement.from, path: ['from'] },
        { id: placement.to, path: ['to'] },
        ...(placement.branches ?? []).map((id, index) => ({ id, path: ['branches', index] })),
      ];
      for (const { id, path } of endpoints) {
        if (id && (!requestIds.has(id) || used.has(id)))
          context.addIssue({
            code: 'custom',
            path: ['requests', i, 'placement', ...path],
            message: 'Trail endpoints must reference distinct features.',
          });
        used.add(id);
      }
      const network = placement.roadNetwork;
      if (!network) return;
      const issue = (message: string) =>
        context.addIssue({
          code: 'custom',
          path: ['requests', i, 'placement', 'roadNetwork'],
          message,
        });
      const anchorIds = new Set(network.anchors.map(({ id }) => id));
      const bindings = new Set(network.anchors.map(({ request, site }) => `${request}/${site}`));
      const anchored = new Set(network.anchors.map(({ request }) => request));
      if (
        anchorIds.size !== network.anchors.length ||
        bindings.size !== network.anchors.length ||
        network.anchors.some(({ request }) => !used.has(request)) ||
        !bindings.has(`${placement.from}/0`) ||
        [...used].some((request) => !anchored.has(request))
      ) {
        issue('Use distinct road anchors belonging to the network’s bound features.');
      }
      if (
        network.anchors.some(({ request, site }) => {
          const feature = requests.find(({ id }) => id === request);
          return (
            !feature ||
            site >= feature.count.allowed.max ||
            (site > 0 &&
              (feature.placement.kind !== 'population' ||
                feature.placement.distribution.kind !== 'site'))
          );
        })
      )
        issue('Road anchors must refer to a site within the feature’s permitted quantity.');
      const links = new Set<string>();
      const segmentIds = new Set<string>();
      const adjacent = new Map(network.anchors.map(({ id }) => [id, [] as string[]]));
      for (const { from, to, id, style } of network.connections) {
        const key = [from, to].sort().join('/');
        if (from === to || !anchorIds.has(from) || !anchorIds.has(to) || links.has(key)) {
          issue('Connect two different road anchors once per pair.');
          continue;
        }
        links.add(key);
        if ((style && !id) || (id && (!style || segmentIds.has(id))))
          issue('Styled road segments need unique IDs and a road style.');
        if (id) segmentIds.add(id);
        adjacent.get(from)!.push(to);
        adjacent.get(to)!.push(from);
      }
      if (network.anchors.some(({ id, kind }) => kind === 'hub' && adjacent.get(id)!.length < 2))
        issue('A road hub needs at least two incident roads.');
      const entry = network.anchors.find(
        ({ request, site }) => request === placement.from && site === 0,
      );
      if (entry) {
        const connected = new Set([entry.id]);
        for (const anchor of connected)
          adjacent.get(anchor)!.forEach((neighbor) => connected.add(neighbor));
        if (connected.size !== anchorIds.size) issue('Connect every road anchor to the entrance.');
      }
    });
    const assigned = new Set<string>();
    for (const node of generationGraph?.nodes ?? []) {
      if (node.kind !== 'site') continue;
      const request = requests.find(({ id }) => id === node.request);
      if (
        assigned.has(node.request) ||
        request?.placement.kind !== 'population' ||
        request.placement.distribution.kind !== 'site'
      ) {
        context.addIssue({
          code: 'custom',
          path: ['generationGraph'],
          message: `Site node ${node.id} needs a unique site request. Check "${node.request}".`,
        });
      }
      assigned.add(node.request);
    }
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
  tags: z.array(z.string()).optional(),
  intent: islandIntentSchema,
});

export type IslandIntent = z.infer<typeof islandIntentSchema>;
export type IslandElementDefinition = z.infer<typeof islandElementSchema>;
export type ElementRequest = z.infer<typeof islandRequestSchema>;
export type Constraint = z.infer<typeof constraint>;
export type ConstraintTarget = z.infer<typeof selector>;
export type IslandPathStyle = z.infer<typeof pathStyle>;
export type Preference = z.infer<typeof preference>;
export type Tile = z.infer<typeof tile>;

export const islandPlacementGeometry = {
  population: 'point',
  beach: 'area',
  trail: 'line',
  pond: 'area',
  building: 'area',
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
  roadSegments: z
    .array(roadConnection.extend({
      centerline: z.array(tile).min(2),
      corridor: z.array(tile).optional(),
    }))
    .max(128)
    .optional(),
  boat: tile.optional(),
  // A pond's shoreline, in tile units from the south-west corner, closed from its last point to its first.
  outline: z.array(z.strictObject({ x: z.number(), y: z.number() })).min(3).optional(),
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
const wireRockHeightsSchema = z.strictObject({
  cellsPerTile: z.literal(CELLS_PER_TILE),
  rle: z.array(z.int().nonnegative()),
});
const wireRockTypesSchema = z.strictObject({
  cellsPerTile: z.literal(CELLS_PER_TILE),
  ids: z.array(resourceId),
  rle: z.array(z.int().nonnegative()),
});
const wireRockVegetationSchema = z.strictObject({
  cellsPerTile: z.literal(CELLS_PER_TILE),
  rle: z.array(z.int().nonnegative()),
});
const rockPieceSchema = z.strictObject({
  id: z.string().trim().min(1),
  x: z.number().finite(),
  y: z.number().finite(),
  baseY: z.number().finite(),
  shape: rockPieceShapeSchema,
  rockTypeId: resourceId,
  radius: z.number().positive().finite(),
  height: z.number().positive().finite(),
  rotation: z.number().finite(),
  seed: z.int(),
});

export const islandCandidateSchema = z
  .strictObject({
    provenance,
    attempt: z.int().nonnegative(),
    width: z.int().positive(),
    height: z.int().positive(),
    terrain: z.array(z.union([z.literal(0), z.literal(1), z.literal(2)])),
    elevation: z.array(z.int().min(-16).max(16)).optional(),
    // Tile slopes as islandSlope values: 0 flat, 1 and 2 the lower and upper half of a ramp rising north, 3 rising
    // east, 4 rising west. Present exactly when elevation is.
    slopes: z.array(z.int().min(0).max(4)).optional(),
    // Ladders by the tile at their foot, south of a straight cliff one level high. Present exactly when elevation is.
    ladders: z.array(tile).optional(),
    // Painted rock heights/types/vegetation in outdoor map wire RLE form (4x4 cells per tile, north-west row-major).
    rockHeights: wireRockHeightsSchema.optional(),
    rockTypes: wireRockTypesSchema.optional(),
    rockVegetation: wireRockVegetationSchema.optional(),
    // Standalone procedural rock pieces (sea stacks, spires, boulders).
    rockPieces: z.array(rockPieceSchema).optional(),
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
    const { elevation } = candidate;
    const settings = provenance.specification.intent.geography;
    if (
      Boolean(elevation) !== Boolean(settings) ||
      (elevation &&
        settings &&
        (elevation.length !== terrain.length ||
          elevation.some(
            (level, i) => level < 0 !== (terrain[i] === 0) || level > settings.relief,
          )))
    )
      issue(
        'elevation',
        'Baked elevation must match the geography settings and land and water grid.',
      );
    const { slopes } = candidate;
    if (
      Boolean(slopes) !== Boolean(elevation) ||
      (slopes &&
        (slopes.length !== terrain.length ||
          slopes.some((slope, i) => slope !== 0 && terrain[i] === 0)))
    )
      issue('slopes', 'Baked slopes must cover the land of the baked elevation.');
    const { ladders } = candidate;
    if (
      Boolean(ladders) !== Boolean(elevation) ||
      ladders?.some(
        ({ x, y }) =>
          x >= width ||
          y + 1 >= height ||
          elevation![(y + 1) * width + x] !== elevation![y * width + x] + 1 ||
          elevation![y * width + x] < 0,
      )
    )
      issue('ladders', 'Each baked ladder must climb one level north from land at its foot.');
    const { rockHeights, rockTypes, rockVegetation, rockPieces } = candidate;
    if (Boolean(rockHeights) !== Boolean(rockTypes))
      issue('rockHeights', 'Baked rock heights and rock types must appear together.');
    if (rockHeights && rockTypes) {
      const cellCount = width * height * CELLS_PER_TILE ** 2;
      const sumRuns = (rle: readonly number[]) => {
        if (rle.length % 2 !== 0) return -1;
        let total = 0;
        for (let i = 1; i < rle.length; i += 2) total += rle[i];
        return total;
      };
      if (sumRuns(rockHeights.rle) !== cellCount)
        issue('rockHeights', `Baked rock heights must cover ${cellCount} cells.`);
      if (rockHeights.rle.some((value, i) => i % 2 === 0 && value > MAX_ROCK_HEIGHT))
        issue('rockHeights', `Baked rock heights must be between 0 and ${MAX_ROCK_HEIGHT} texels.`);
      if (sumRuns(rockTypes.rle) !== cellCount)
        issue('rockTypes', `Baked rock types must cover ${cellCount} cells.`);
      if (rockTypes.rle.some((value, i) => i % 2 === 0 && value > rockTypes.ids.length))
        issue('rockTypes', 'Baked rock type index exceeds listed IDs.');
      if (rockVegetation && sumRuns(rockVegetation.rle) !== cellCount)
        issue('rockVegetation', `Baked rock vegetation must cover ${cellCount} cells.`);
      if (rockVegetation?.rle.some((value, i) => i % 2 === 0 && value > 2))
        issue('rockVegetation', 'Baked rock vegetation values must be 0, 1, or 2.');
    } else if (rockVegetation) {
      issue('rockVegetation', 'Baked rock vegetation requires rock heights.');
    }
    if (rockPieces && new Set(rockPieces.map(({ id }) => id)).size !== rockPieces.length)
      issue('rockPieces', 'Rock piece IDs must be unique.');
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
    for (const {
      anchor,
      boat,
      footprint,
      clearance,
      corridor,
      centerline,
      roadSegments,
    } of instances) {
      if (roadSegments?.some(({ style, corridor }) => {
        if (!style) return false;
        const placement = definitions.get(style)?.placement;
        return placement?.kind !== 'trail' || !placement.roadStyle || !corridor?.length;
      })) {
        issue('instances', 'Styled roads require a recorded road style and corridor.');
      }
      if (
        [
          anchor,
          ...(boat ? [boat] : []),
          ...footprint,
          ...clearance,
          ...corridor,
          ...(centerline ?? []),
          ...(roadSegments ?? []).flatMap((segment) => [
            ...segment.centerline,
            ...(segment.corridor ?? []),
          ]),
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
