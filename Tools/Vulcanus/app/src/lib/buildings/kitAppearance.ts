import { z } from 'zod';
import defaults from './kitAppearanceDefaults.json';

const color = z.string().regex(/^#[\da-f]{6}$/i);
const fraction = z.number().min(0).max(1);
const pixels = z.number().min(0).max(32);
const intensity = z.number().min(0).max(8);
const distance = z.number().min(0).max(2);
const direction = z.number().min(-20).max(20);
const light = z.strictObject({ color, intensity });
const directed = light.extend({ x: direction, y: direction, z: direction }).refine(
  ({ x, y, z }) => x !== 0 || y !== 0 || z !== 0,
  'A directional light needs a direction.',
);
const assetId = z.string().regex(/^[a-z0-9_]*$/);
/** Block roof kinds a 3D kit can build. Each kit lists the ones its style offers. */
export const KIT_ROOF_KINDS = ['gable', 'hip', 'shed', 'flat'] as const;
export const ADORNMENT_WALLS = ['south', 'north', 'west', 'east'] as const;
/** Where a rule places details: one of the walls, or standing on a flat roof's deck. */
export const ADORNMENT_SURFACES = [...ADORNMENT_WALLS, 'courtyard', 'roof'] as const;
export const ADORNMENT_MODES = ['scatter', 'weathered', 'entrance', 'above-entrance'] as const;
/** Modes that place a single detail by the front door. */
export const isEntranceMode = (mode: typeof ADORNMENT_MODES[number]) => mode === 'entrance' || mode === 'above-entrance';
const ruleId = z.string().regex(/^[a-z0-9_-]+$/);
const distinct = (items: string[]) => new Set(items).size === items.length;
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
}).refine(({ minHeight, maxHeight }) => minHeight <= maxHeight, 'Maximum height must be at least the minimum.')
  .refine(({ mode, count, walls }) => !isEntranceMode(mode) || (count === 1 && walls.length === 1 && walls[0] === 'south'),
    'An entrance rule places one detail on the front wall.')
  .refine(({ mode, walls }) => !walls.includes('roof') || (walls.length === 1 && mode === 'scatter'),
    'A roof rule scatters details on the roof alone.');

const defaultWeathering = { color: '#705b44', strength: 0, scalePixels: 16 };
const wallWeathering = z.strictObject({
  color, strength: fraction, scalePixels: z.number().int().min(2).max(128),
});
export type AdornmentRule = z.infer<typeof adornmentRule>;
export type WallWeathering = z.infer<typeof wallWeathering>;

export const appearanceSchema = z.strictObject({
  grade: z.strictObject({
    saturation: z.number().min(0).max(3), contrast: z.number().min(0).max(3),
    outlinePixels: z.number().int().min(0).max(3), outlineColor: color,
    litEdgeMix: fraction, shadeEdgeMix: fraction,
  }),
  sun: directed.refine(({ y }) => y >= 1, 'Sun Y must be at least 1.'),
  ambient: light,
  bounce: directed,
  orbitSun: directed,
  orbitAmbient: light,
  shadows: z.strictObject({
    groundColor: color, groundOpacity: fraction, contactColor: color, contactOpacity: fraction,
    beamPixels: pixels, sillPixels: pixels,
    sidePixels: pixels.default(defaults.shadows.sidePixels),
  }),
  roof: z.strictObject({
    overhang: distance,
    frontRidgeSize: distance, sideRidgeSize: distance, rakePixels: pixels,
    rakeDepth: distance, rakeProjection: distance,
    rearRake: z.boolean().default(defaults.roof.rearRake),
    kinds: z.array(z.enum(KIT_ROOF_KINDS)).min(1).default(defaults.roof.kinds as typeof KIT_ROOF_KINDS[number][]),
    shadeVariation: z.number().min(0).max(20).default(0),
    mossAmount: fraction.default(0), chipAmount: fraction.default(0),
    fineWear: fraction.default(0),
    parapetHeight: distance.default(defaults.roof.parapetHeight),
    copingPixels: pixels.default(defaults.roof.copingPixels),
    merlonPixels: pixels.default(defaults.roof.merlonPixels),
    merlonGapPixels: pixels.default(defaults.roof.merlonGapPixels),
    merlonHeightPixels: pixels.default(defaults.roof.merlonHeightPixels),
    eavePixels: pixels,
    lightFace: color, shadeFace: color, underside: color,
  }),
  facade: z.strictObject({
    plinthHeight: distance,
    plinthDepthPixels: pixels.default(defaults.facade.plinthDepthPixels), beamHeight: distance, postPixels: pixels,
    trimProjection: distance, stepDepthPixels: pixels, stepExtraWidthPixels: pixels,
    jambWidthPixels: pixels, jambDepthPixels: pixels,
    sillHeightPixels: pixels, sillDepthPixels: pixels, sillOverhangPixels: pixels, ventTint: color,
    friezePixels: pixels.default(defaults.facade.friezePixels),
  }),
  pieces: z.strictObject({
    door: assetId, smallWindow: assetId, window: assetId,
    largeWindow: assetId.default(defaults.pieces.largeWindow), vent: assetId,
    roofMaterial: assetId, ridgeMaterial: assetId.default(defaults.pieces.ridgeMaterial),
    wall: assetId, gableFill: assetId, frame: assetId,
    foundation: assetId, trim: assetId.default(defaults.pieces.trim),
    frieze: assetId.default(defaults.pieces.frieze), rake: assetId, eave: assetId, ridge: assetId,
    wainscot: assetId.default(defaults.pieces.wainscot),
    stairs: assetId.default(defaults.pieces.stairs),
  }),
  interior: z.strictObject({
    boundOutline: color, boundColor: color, boundPixels: pixels,
    propShadowColor: color.default(defaults.interior.propShadowColor),
    propShadowOpacity: fraction.default(defaults.interior.propShadowOpacity),
    propShadowX: z.number().int().min(-8).max(8).default(defaults.interior.propShadowX),
    propShadowY: z.number().int().min(-8).max(8).default(defaults.interior.propShadowY),
    propContactOpacity: fraction.default(defaults.interior.propContactOpacity),
    skirtingPixels: pixels.default(defaults.interior.skirtingPixels),
    wallBeamPixels: pixels.default(defaults.interior.wallBeamPixels),
    wallPostPixels: pixels.default(defaults.interior.wallPostPixels),
    wainscotHeight: distance.default(defaults.interior.wainscotHeight),
    railPixels: pixels.default(defaults.interior.railPixels),
    backWallHeight: z.number().min(0.5).max(8).default(defaults.interior.backWallHeight),
    borderColor: color.default(defaults.interior.borderColor),
    borderLineColor: color.default(defaults.interior.borderLineColor),
    borderOutlineColor: color.default(defaults.interior.borderOutlineColor),
  }).default(defaults.interior),
  adornments: z.strictObject({
    rules: z.array(adornmentRule).refine((rules) => distinct(rules.map(({ id }) => id)), 'Adornment rule IDs must be unique.'),
    weathering: wallWeathering,
  }).default({ rules: [], weathering: defaultWeathering }),
});
export type KitAppearance = z.infer<typeof appearanceSchema>;
export const defaultKitAppearance = appearanceSchema.parse(defaults);

export const pieceCatalogs = {
  door: 'sprites', smallWindow: 'sprites', window: 'sprites', largeWindow: 'sprites', vent: 'sprites',
  roofMaterial: 'materials', ridgeMaterial: 'materials',
  wall: 'materials', gableFill: 'materials',
  frame: 'materials', foundation: 'materials', trim: 'materials', frieze: 'materials', wainscot: 'materials', stairs: 'materials',
  rake: 'geometry', eave: 'geometry', ridge: 'geometry',
} as const;

type AppearanceAssets = {
  geometry: { id: string }[];
  materials: { id: string; category: string }[];
  sprites: { id: string; placement: string; category: string }[];
};

export function availableKitPieces(assets: AppearanceAssets, field: keyof typeof pieceCatalogs) {
  const catalog = pieceCatalogs[field];
  if (field === 'roofMaterial' || field === 'ridgeMaterial')
    return assets.materials.filter(({ category }) => category === 'roof');
  return catalog === 'sprites'
    ? assets.sprites.filter(({ placement }) => placement === 'wall')
    : assets[catalog];
}

/** Props that stand upright on a flat roof's deck. */
export function roofAdornmentSprites<T extends AppearanceAssets['sprites'][number]>(sprites: T[]) {
  return sprites.filter(({ placement, category }) => placement === 'billboard' && category === 'clutter');
}

export function wallAdornmentSprites<T extends AppearanceAssets['sprites'][number]>(sprites: T[]) {
  return sprites.filter(({ placement, category }) =>
    placement === 'wall' && (category === 'decal' || category === 'clutter' || category === 'ornament'));
}

export function appearanceProblems(appearance: KitAppearance, assets: AppearanceAssets) {
  const problems = Object.entries(appearance.pieces).flatMap(([field, id]) => {
    if (!id) return [];
    const found = availableKitPieces(assets, field as keyof typeof pieceCatalogs)
      .some((entry) => entry.id === id);
    return found ? [] : [`Appearance field ${field} references missing ${id}.`];
  });
  const wallSprites = new Set(wallAdornmentSprites(assets.sprites).map(({ id }) => id));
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
