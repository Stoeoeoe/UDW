import { z } from 'zod';
import defaults from './kitAppearanceDefaults.json';
import { LOCAL_ID_PATTERN, RESOURCE_ID_PATTERN } from '../resourceIds';

const color = z.string().regex(/^#[\da-f]{6}$/i);
const fraction = z.number().min(0).max(1);
const pixels = z.number().min(0).max(32);
const intensity = z.number().min(0).max(8);
const distance = z.number().min(0).max(2);
/** A member's rectangular cross-section, in art pixels. */
const profile = z.strictObject({
  /** The face the camera sees: a horizontal member's height, a post's width. */
  thickness: pixels,
  /** How far it stands out of the wall face. */
  projection: pixels,
});
/** A member across an opening, longer than the opening by `overhang` pixels, both ends together. */
const spanning = profile.extend({ overhang: pixels });
/** A board along a gable's verge. */
const verge = z.strictObject({
  /** Its width up the slope, the face the camera sees; also the width of the east and west eave boards. */
  thickness: pixels,
  /** How deep it is, out of the gable face. */
  depth: pixels,
  /** How far its middle stands past the roof's edge. */
  projection: pixels,
});
/** A ridge cap, as wide as `width` pixels; its height keeps the cap piece's proportions. */
const ridge = z.strictObject({ width: pixels });
/** A parapet's crenellation: merlons `thickness` tall and `width` wide, `gap` pixels apart; 0 wide for none. */
const merlon = z.strictObject({ thickness: pixels, width: pixels, gap: pixels });
export type MemberProfile = z.infer<typeof spanning> | z.infer<typeof profile>;
const direction = z.number().min(-20).max(20);
const light = z.strictObject({ color, intensity });
const directed = light.extend({ x: direction, y: direction, z: direction }).refine(
  ({ x, y, z }) => x !== 0 || y !== 0 || z !== 0,
  'A directional light needs a direction.',
);
const assetId = z.string().regex(/^[a-z0-9_]*$/);
/** A material of the library, or empty for none. */
const materialId = z.string().refine((id) => id === '' || RESOURCE_ID_PATTERN.test(id), 'Use a library material ID.');
/** Block roof kinds a 3D kit can build. Each kit lists the ones its style offers. */
export const KIT_ROOF_KINDS = ['gable', 'hip', 'shed', 'flat'] as const;
/**
 * Wall roles, relative to the entrance: the front is the entrance's wall, the back faces away from it and the sides
 * are the other two.
 */
export const ADORNMENT_WALLS = ['front', 'side', 'back'] as const;
/** Where a rule places details: a wall role, the walls round a court, or a flat roof's deck. */
export const ADORNMENT_SURFACES = [...ADORNMENT_WALLS, 'courtyard', 'roof'] as const;
export const ADORNMENT_MODES = ['scatter', 'weathered', 'entrance', 'above-entrance'] as const;
/** Modes that place a single detail by the front door. */
export const isEntranceMode = (mode: typeof ADORNMENT_MODES[number]) => mode === 'entrance' || mode === 'above-entrance';
const ruleId = z.string().regex(/^[a-z0-9_-]+$/);
const distinct = (items: unknown[]) => new Set(items).size === items.length;
const adornmentRule = z.strictObject({
  id: ruleId,
  name: z.string().trim().min(1),
  sprites: z.array(assetId.min(1)).min(1).refine(distinct, 'Choose each sprite once.'),
  walls: z.array(z.enum(ADORNMENT_SURFACES)).min(1).refine(distinct, 'Choose each wall once.'),
  mode: z.enum(ADORNMENT_MODES),
  minHeight: z.number().int().nonnegative(),
  maxHeight: z.number().int().nonnegative(),
  chance: fraction,
  count: z.number().int().min(1).max(16),
  /** The project tag a building must have for the rule to apply; absent for every building. */
  onlyTagged: z.string().regex(/^[a-z0-9_-]+$/).optional(),
}).refine(({ minHeight, maxHeight }) => minHeight <= maxHeight, 'Maximum height must be at least the minimum.')
  .refine(({ mode, count, walls }) => !isEntranceMode(mode) || (count === 1 && walls.length === 1 && walls[0] === 'front'),
    'An entrance rule places one detail on the front wall.')
  .refine(({ mode, walls }) => !walls.includes('roof') || (walls.length === 1 && mode === 'scatter'),
    'A roof rule scatters details on the roof alone.');

const moduleRoof = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('flat') }),
  z.strictObject({ kind: z.literal('gable'), ridge: z.enum(['x', 'y']), rise: z.number().positive() }),
  z.strictObject({ kind: z.literal('hip'), rise: z.number().positive() }),
  z.strictObject({ kind: z.literal('shed'), side: z.enum(['north', 'south', 'east', 'west']), rise: z.number().positive() }),
]);
/**
 * A block a building can place by name, such as a belfry or a wind tower: its footprint, storeys, roof and the windows
 * in its walls, positioned in tiles from its north-west corner. Each kit defines the modules it offers its own way.
 */
const featureModule = z.strictObject({
  id: ruleId,
  name: z.string().trim().min(1),
  width: z.number().int().min(1), depth: z.number().int().min(1),
  storeys: z.number().int().min(1),
  /** Wall head in tiles; without it, the kit's storey height times the storeys. */
  height: z.number().positive().optional(),
  roof: moduleRoof,
  windows: z.array(z.strictObject({
    id: ruleId,
    x: z.number().int().min(0), y: z.number().int().min(0),
    side: z.enum(['north', 'south', 'east', 'west']),
    size: z.enum(['small', 'medium', 'large']),
    bottom: z.number().min(0),
    halfStep: z.boolean().optional(),
  })).refine((windows) => distinct(windows.map(({ id }) => id)), 'Window IDs must be unique within a module.'),
  /** Without it the module stamps a block; `open` modules, such as a pergola, stamp none and are only their pieces. */
  open: z.literal(true).optional(),
  /**
   * Kit pieces stood with the module, positioned in tiles from its north-west corner. A piece stands centred on its
   * point, `up` tiles above the ground, turned by `turn` quarter turns.
   */
  pieces: z.array(z.strictObject({
    id: ruleId,
    piece: z.string().min(1),
    x: z.number(), y: z.number(),
    up: z.number().min(0).optional(),
    turn: z.number().int().min(0).max(3).optional(),
  })).refine((pieces) => distinct(pieces.map(({ id }) => id)), 'Piece IDs must be unique within a module.').default([]),
}).superRefine(({ width, depth, windows, open }, context) => {
  if (open && windows.length) context.addIssue({ code: 'custom', path: ['windows'], message: 'An open module has no windows.' });
  windows.forEach(({ x, y, side }, index) => {
    const edge = side === 'north' ? y === 0 : side === 'south' ? y === depth - 1 :
      side === 'west' ? x === 0 : x === width - 1;
    if (x >= width || y >= depth || !edge)
      context.addIssue({ code: 'custom', path: ['windows', index], message: 'Place the window on its wall’s outer row or column.' });
  });
});

export const FACADE_BAYS = ['edge', 'middle', 'entrance'] as const;
/**
 * Puts a window in every bay of the walls with a role that the rule's bay kinds and storeys match, unless something
 * already stands there. `storeys` counts from the ground storey, 0; empty means every storey.
 */
const facadeWindowRule = z.strictObject({
  id: ruleId,
  walls: z.array(z.enum([...ADORNMENT_WALLS, 'courtyard'])).min(1).refine(distinct, 'Choose each wall once.'),
  storeys: z.array(z.number().int().nonnegative()).refine(distinct, 'Choose each storey once.'),
  bays: z.array(z.enum(FACADE_BAYS)).min(1).refine(distinct, 'Choose each bay once.'),
  size: z.enum(['small', 'medium', 'large']),
});

const defaultWeathering = { scalePixels: 16, shadeStep: 0.08, patchShades: 0, dampShades: 0, dampPixels: 0, streakPixels: 0 };
/**
 * Weathering darkens the wall's own texels by whole shade steps, so it reuses the wall's colours under the same light
 * instead of mixing in a tint.
 */
const wallWeathering = z.strictObject({
  scalePixels: z.number().int().min(2).max(128),
  /** How much darker each shade step makes a texel, as a fraction of its colour. */
  shadeStep: fraction,
  /** Shade steps at the darkest of the soft patches; 0 for none. */
  patchShades: z.number().int().min(0).max(3),
  /** Shade steps at the foot of the damp band and just under each sill; 0 for none. */
  dampShades: z.number().int().min(0).max(3),
  /** How high the damp band rises from the plinth, in art pixels; 0 for none. */
  dampPixels: z.number().int().min(0).max(64),
  /** How far the streak under each window sill runs down the wall, in art pixels; 0 for none. */
  streakPixels: z.number().int().min(0).max(64),
});
export type AdornmentRule = z.infer<typeof adornmentRule>;
export type WallWeathering = z.infer<typeof wallWeathering>;

const compoundWallStyleSchema = z.strictObject({
  material: materialId,
  coping: materialId,
  height: z.number().min(0.25).max(6),
  thickness: z.number().int().min(1).max(16),
  pillarEvery: z.number().int().min(0).max(16),
});

const fenceStyleSchema = compoundWallStyleSchema.extend({
  id: z.string().regex(LOCAL_ID_PATTERN),
  name: z.string().trim().min(1),
  railCount: z.number().int().min(1).max(4),
});

export const appearanceSchema = z.strictObject({
  grade: z.strictObject({
    saturation: z.number().min(0).max(3), contrast: z.number().min(0).max(3),
    outlinePixels: z.number().int().min(0).max(3), outlineColor: color,
    litEdgeMix: fraction, shadeEdgeMix: fraction,
    /**
     * Whether lines are drawn inside the house from its geometry: outlines where a part stands in front of what lies
     * behind it, inlines along sharp creases and where a surface stands a little in front of the one beside it.
     */
    innerOutline: z.boolean().default(defaults.grade.innerOutline),
    /** How far an inline is drawn from its surface toward the outline colour: 1 matches the outlines, 0 draws none. */
    inlineShade: fraction.default(defaults.grade.inlineShade),
  }),
  orbitSun: directed,
  orbitAmbient: light,
  shadows: z.strictObject({
    contactColor: color, contactOpacity: fraction,
    beamPixels: pixels, sillPixels: pixels,
    sidePixels: pixels.default(defaults.shadows.sidePixels),
  }),
  roof: z.strictObject({
    overhang: distance,
    rearRake: z.boolean().default(defaults.roof.rearRake),
    kinds: z.array(z.enum(KIT_ROOF_KINDS)).min(1).default(defaults.roof.kinds as typeof KIT_ROOF_KINDS[number][]),
    shadeVariation: z.number().min(0).max(20).default(0),
    wearMaterials: z.array(materialId.refine(Boolean, 'Choose a roof material.')).refine(distinct, 'Choose each roof material once.').default([]),
    mossAmount: fraction.default(0), chipAmount: fraction.default(0),
    fineWear: fraction.default(0),
    parapetHeight: distance.default(defaults.roof.parapetHeight),
    /** Fraction of flat-roof parapet tiles that crumble into lower stepped ruin spans. */
    parapetDecay: fraction.default(defaults.roof.parapetDecay),
    /** Whether merlons also stand on the side and back parapets of flat roofs, not only on the front. */
    merlonSides: z.boolean().default(defaults.roof.merlonSides),
  }),
  facade: z.strictObject({ ventTint: color }),
  /** The members laid along the walls, each a rectangular cross-section. */
  members: z.strictObject({
    /** The foundation band at the foot of the walls; it stands out on south faces only. */
    plinth: profile,
    /** The timber beams over each upper floor's slab edge and under the eave. */
    wallBeam: profile,
    /** The posts at the outside corners; its thickness is the post's width. */
    cornerPost: profile,
    /** Under each window. */
    sill: spanning,
    /** Over each window. */
    lintel: spanning,
    /** The band along the top of a front wall, under the eave or on a parapet. */
    frieze: profile,
    /** The cap along a parapet; its projection is the overhang on the outer front wall. */
    coping: profile,
    /** The merlons standing on a flat roof's parapet. */
    merlon,
    /** The board along a gable's verge, and its width the east and west eave boards'. */
    rake: verge,
    /** The board along the eaves, as deep as the roof's overhang. */
    eave: z.strictObject({ thickness: pixels }),
    /** The cap along a ridge running north–south, seen end-on from the front. */
    frontRidge: ridge,
    /** The cap along a ridge running east–west, seen along its length. */
    sideRidge: ridge,
    /**
     * Inside, along the foot of each visible north wall face. The inside members stand out of the wainscot panels where
     * there are any.
     */
    skirting: profile,
    /** Inside, under the top of each visible north wall face. */
    insideBeam: profile,
    /** Inside, at each end of a north wall face; its thickness is the post's width. */
    insidePost: profile,
    /** Inside, along the top of the wainscot panels. */
    rail: profile,
  }),
  pieces: z.strictObject({
    door: assetId, smallWindow: assetId, window: assetId,
    largeWindow: assetId.default(defaults.pieces.largeWindow), vent: assetId,
    /** The wall sprite drawn for each floor-beam end on the front and back walls; empty for none. */
    beamEnd: assetId.default(defaults.pieces.beamEnd),
    /** The wall sprite standing on the ridge end above each front gable; empty for none. */
    acroterion: assetId.default(defaults.pieces.acroterion),
    /** The wall sprite that replaces the window sprite, such as a glazed one on buildings with its tag; empty for none. */
    glazedWindow: assetId.default(defaults.pieces.glazedWindow),
    /** The wall sprite that replaces the door sprite, such as a carved one on buildings with its tag; empty for none. */
    ornateDoor: assetId.default(defaults.pieces.ornateDoor),
    roofMaterial: materialId, ridgeMaterial: materialId.default(defaults.pieces.ridgeMaterial),
    wall: materialId, gableFill: materialId, frame: materialId, cornerPost: materialId.default(''),
    /** The material of the lintel over each window, as deep as its sill; empty for none. */
    lintel: materialId.default(defaults.pieces.lintel),
    foundation: materialId, trim: materialId.default(defaults.pieces.trim),
    frieze: materialId.default(defaults.pieces.frieze), rake: assetId, eave: assetId, ridge: assetId,
    /**
     * The drawn cross-section of the bordered ridge cap, scaled to the ridge's width; empty to lay the ridge piece
     * instead.
     */
    ridgeProfile: assetId.default(defaults.pieces.ridgeProfile),
    /**
     * The cross-section of the saddle on a roof material with `ridge: saddle`, scaled as the ridge cap's is, so it is
     * drawn at its size beside the cap; empty for a round cap there too.
     */
    saddleProfile: assetId.default(defaults.pieces.saddleProfile),
    /**
     * The cross-section of the roll along the edges of a roof material with `edges: rolled`, scaled to the eave or rake
     * board's thickness; its origin sits on the roof's edge. Empty for boards there too.
     */
    rollProfile: assetId.default(defaults.pieces.rollProfile),
    /**
     * The piece from the `door` collection built round every door: boxes whose stretch spans fit the doorway. Its
     * span up starts at the threshold, so the door stands that high; empty for a bare doorway.
     */
    doorSurround: assetId.default(defaults.pieces.doorSurround),
    /**
     * The piece from the `window_surround` collection built round every window in place of its sill and lintel: boxes
     * whose stretch spans fit the window art, its origin at the art's foot. Empty for a sill and lintel.
     */
    windowSurround: assetId.default(defaults.pieces.windowSurround),
    /**
     * The piece from the `railing` collection laid along the flat roof edges that face a court, in place of the solid
     * parapet: boxes whose stretch span across repeats to fill the run. Empty for the parapet.
     */
    railing: assetId.default(defaults.pieces.railing),
    /**
     * The piece from the `merlon` collection laid along the front parapet of flat roofs in place of the plain merlons
     * of the merlon member: boxes whose stretch span across repeats, each module one merlon and its gap. Empty for
     * plain merlons.
     */
    merlon: assetId.default(defaults.pieces.merlon),
    wainscot: materialId.default(defaults.pieces.wainscot),
    stairs: materialId.default(defaults.pieces.stairs),
    /** The material of flat roof decks; empty for the wall's. */
    deck: materialId.default(defaults.pieces.deck),
  }),
  /** The tag a building must have for a finish asset to appear on it; empty for every building. */
  pieceTags: z.strictObject({
    acroterion: z.string().regex(/^[a-z0-9_-]*$/).default(defaults.pieceTags.acroterion),
    frieze: z.string().regex(/^[a-z0-9_-]*$/).default(defaults.pieceTags.frieze),
    glazedWindow: z.string().regex(/^[a-z0-9_-]*$/).default(defaults.pieceTags.glazedWindow),
    ornateDoor: z.string().regex(/^[a-z0-9_-]*$/).default(defaults.pieceTags.ornateDoor),
  }).default(defaults.pieceTags),
  interior: z.strictObject({
    boundOutline: color, boundColor: color, boundPixels: pixels,
    propShadowColor: color.default(defaults.interior.propShadowColor),
    propShadowOpacity: fraction.default(defaults.interior.propShadowOpacity),
    propShadowX: z.number().int().min(-8).max(8).default(defaults.interior.propShadowX),
    propShadowY: z.number().int().min(-8).max(8).default(defaults.interior.propShadowY),
    propContactOpacity: fraction.default(defaults.interior.propContactOpacity),
    wainscotHeight: distance.default(defaults.interior.wainscotHeight),
    backWallHeight: z.number().min(0.5).max(8).default(defaults.interior.backWallHeight),
    borderColor: color.default(defaults.interior.borderColor),
    borderLineColor: color.default(defaults.interior.borderLineColor),
    borderOutlineColor: color.default(defaults.interior.borderOutlineColor),
  }).default(defaults.interior),
  /** The block templates a building can place as features. */
  modules: z.array(featureModule).refine((modules) => distinct(modules.map(({ id }) => id)), 'Module IDs must be unique.')
    .default([]),
  /** The look of the free-standing walls a building draws round its yards. */
  compoundWall: compoundWallStyleSchema.default({ material: '', coping: '', height: 1.5, thickness: 4, pillarEvery: 4 }),
  /** Rail fences that can be assigned to individual compound-wall paths. */
  fences: z.array(fenceStyleSchema).refine((fences) => distinct(fences.map(({ id }) => id)), 'Fence IDs must be unique.')
    .default([]),
  /** How walls are cut into bays, and the windows placed in them. */
  bays: z.strictObject({
    /** The width of a bay in tiles; a wall run is divided into as many whole bays as come nearest to it. */
    width: z.number().min(1).max(8),
    windows: z.array(facadeWindowRule).refine((rules) => distinct(rules.map(({ id }) => id)), 'Window rule IDs must be unique.'),
  }).default({ width: 3, windows: [] }),
  adornments: z.strictObject({
    rules: z.array(adornmentRule).refine((rules) => distinct(rules.map(({ id }) => id)), 'Adornment rule IDs must be unique.'),
    weathering: wallWeathering,
  }).default({ rules: [], weathering: defaultWeathering }),
});
export type KitAppearance = z.infer<typeof appearanceSchema>;
export const defaultKitAppearance = appearanceSchema.parse(defaults);

export function compoundWallStyle(appearance: KitAppearance, fence?: string):
  (KitAppearance['compoundWall'] & { railCount?: number }) | undefined {
  return fence === undefined ? appearance.compoundWall : appearance.fences.find(({ id }) => id === fence);
}

export const pieceCatalogs = {
  door: 'sprites', smallWindow: 'sprites', window: 'sprites', largeWindow: 'sprites', vent: 'sprites', beamEnd: 'sprites', acroterion: 'sprites', glazedWindow: 'sprites', ornateDoor: 'sprites',
  roofMaterial: 'materials', ridgeMaterial: 'materials',
  wall: 'materials', gableFill: 'materials',
  frame: 'materials', cornerPost: 'materials', lintel: 'materials', foundation: 'materials', trim: 'materials', frieze: 'materials', wainscot: 'materials', stairs: 'materials', deck: 'materials',
  rake: 'geometry', eave: 'geometry', ridge: 'geometry', doorSurround: 'geometry', windowSurround: 'geometry', railing: 'geometry', merlon: 'geometry',
  ridgeProfile: 'profiles', saddleProfile: 'profiles', rollProfile: 'profiles',
} as const;

type AppearanceAssets = {
  geometry: { id: string; category: string; texture?: string; boxes?: unknown[]; stretch?: { x?: unknown; y?: unknown } }[];
  materials: { id: string; category: string }[];
  sprites: { id: string; placement: string; category: string }[];
  profiles: { id: string }[];
};

export function availableKitPieces(assets: AppearanceAssets, field: keyof typeof pieceCatalogs) {
  const catalog = pieceCatalogs[field];
  if (field === 'roofMaterial' || field === 'ridgeMaterial')
    return assets.materials.filter(({ category }) => category === 'roof');
  if (field === 'doorSurround') return assets.geometry.filter(({ category }) => category === 'door_surround');
  if (field === 'railing' || field === 'merlon') return assets.geometry.filter(({ category }) => category === field);
  if (field === 'windowSurround') return assets.geometry.filter(({ category }) => category === 'window_surround');
  // A door may also be a piece painted by hand.
  if (field === 'door' || field === 'ornateDoor')
    return [...assets.sprites.filter(({ placement }) => placement === 'wall'),
      ...assets.geometry.filter(({ category, texture }) => category === 'door' && texture)];
  return catalog === 'sprites'
    ? assets.sprites.filter(({ placement }) => placement === 'wall')
    : assets[catalog];
}

/**
 * Whether a module's features stand on whole tiles: those that stamp a block or windows do, as the massing counts in
 * tiles. An open module is only its pieces, so it may stand between tiles.
 */
export const standsOnTiles = (module: KitAppearance['modules'][number]) => !module.open || module.windows.length > 0;

/** Props that stand upright on a flat roof's deck. */
export function roofAdornmentSprites<T extends AppearanceAssets['sprites'][number]>(sprites: T[]) {
  return sprites.filter(({ placement, category }) => placement === 'billboard' && category === 'clutter');
}

export function wallAdornmentSprites<T extends AppearanceAssets['sprites'][number]>(sprites: T[]) {
  return sprites.filter(({ placement, category }) =>
    placement === 'wall' && ['decal', 'wear', 'clutter', 'ornament'].includes(category));
}

export function appearanceProblems(appearance: KitAppearance, assets: AppearanceAssets) {
  const problems = Object.entries(appearance.pieces).flatMap(([field, id]) => {
    if (!id) return [];
    const found = availableKitPieces(assets, field as keyof typeof pieceCatalogs)
      .some((entry) => entry.id === id);
    return found ? [] : [`Appearance field ${field} references missing ${id}.`];
  });
  for (const [field, name] of [['railing', 'Railing'], ['merlon', 'Merlon']] as const) {
    const repeated = assets.geometry.find(({ id }) => id === appearance.pieces[field]);
    if (repeated && (!repeated.boxes || !repeated.stretch?.x))
      problems.push(`${name} ${repeated.id} needs to be made of boxes, with a stretch span across.`);
  }
  for (const [field, name] of [['doorSurround', 'Door'], ['windowSurround', 'Window']] as const) {
    const surround = assets.geometry.find(({ id }) => id === appearance.pieces[field]);
    if (surround && (!surround.boxes || !surround.stretch?.x || !surround.stretch.y))
      problems.push(`${name} surround ${surround.id} needs to be made of boxes, with a stretch span across and up.`);
  }
  for (const module of appearance.modules)
    for (const { piece } of module.pieces)
      if (!assets.geometry.some(({ id }) => id === piece)) problems.push(`Module ${module.name} stands missing piece ${piece}.`);
  const wallMaterials = availableKitPieces(assets, 'wall');
  for (const [label, style] of [['Compound wall', appearance.compoundWall] as const,
    ...appearance.fences.map((fence) => [`Fence ${fence.name}`, fence] as const)]) {
    for (const field of ['material', 'coping'] as const) {
      const id = style[field];
      if (id && !wallMaterials.some((material) => material.id === id))
        problems.push(`${label} ${field} ${id} is not a wall material of the kit.`);
    }
  }
  const wallSprites = new Set(wallAdornmentSprites(assets.sprites).map(({ id }) => id));
  const roofMaterials = availableKitPieces(assets, 'roofMaterial');
  for (const id of appearance.roof.wearMaterials)
    if (!roofMaterials.some((material) => material.id === id)) problems.push(`Roof wear requires roof material ${id}.`);
  const roofSprites = new Set(roofAdornmentSprites(assets.sprites).map(({ id }) => id));
  for (const rule of appearance.adornments.rules) {
    const roof = rule.walls.includes('roof');
    for (const id of rule.sprites)
      if (!(roof ? roofSprites : wallSprites).has(id))
        problems.push(`Adornment ${rule.name} requires ${roof ? 'roof prop' : 'wall detail'} ${id}.`);
  }
  return problems;
}

export function initialKitAppearance(assets: AppearanceAssets): KitAppearance {
  const pieces = { ...defaultKitAppearance.pieces };
  for (const field of Object.keys(pieces) as (keyof typeof pieces)[])
    if (!availableKitPieces(assets, field).some(({ id }) => id === pieces[field])) pieces[field] = '';
  if (!pieces.smallWindow && availableKitPieces(assets, 'smallWindow').some(({ id }) => id === 'window_small'))
    pieces.smallWindow = 'window_small';
  return { ...defaultKitAppearance, pieces };
}
