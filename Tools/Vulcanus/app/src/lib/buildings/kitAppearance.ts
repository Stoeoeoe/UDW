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
    beamPixels: pixels, sillPixels: pixels, gableColor: color, gablePixels: pixels,
    sidePixels: pixels.default(defaults.shadows.sidePixels),
    ridgeColor: color.default(defaults.shadows.ridgeColor),
    ridgePixels: pixels.default(defaults.shadows.ridgePixels),
    ridgeOpacity: fraction.default(defaults.shadows.ridgeOpacity),
  }),
  roof: z.strictObject({
    overhang: distance, pitch: z.number().min(0.25).max(3), ridgeRiseRatio: fraction,
    frontRidgeSize: distance, sideRidgeSize: distance, rakePixels: pixels,
    rakeDepth: distance, rakeProjection: distance,
    rearRake: z.boolean().default(defaults.roof.rearRake),
    eavePixels: pixels,
    lightFace: color, shadeFace: color, underside: color,
  }),
  facade: z.strictObject({
    plinthHeight: distance,
    plinthDepthPixels: pixels.default(defaults.facade.plinthDepthPixels), beamHeight: distance, postPixels: pixels,
    trimProjection: distance, stepDepthPixels: pixels, stepExtraWidthPixels: pixels,
    jambWidthPixels: pixels, jambDepthPixels: pixels,
    sillHeightPixels: pixels, sillDepthPixels: pixels, sillOverhangPixels: pixels, ventTint: color,
  }),
  pieces: z.strictObject({
    door: assetId, smallWindow: assetId, window: assetId,
    largeWindow: assetId.default(defaults.pieces.largeWindow), vent: assetId,
    roofMaterial: assetId, ridgeMaterial: assetId.default(defaults.pieces.ridgeMaterial),
    roofEdgeMaterial: assetId.default(defaults.pieces.roofEdgeMaterial),
    wall: assetId, gableFill: assetId, frame: assetId,
    foundation: assetId, trim: assetId.default(defaults.pieces.trim), rake: assetId, eave: assetId, ridge: assetId,
  }),
});
export type KitAppearance = z.infer<typeof appearanceSchema>;
export const defaultKitAppearance = appearanceSchema.parse(defaults);

export const pieceCatalogs = {
  door: 'sprites', smallWindow: 'sprites', window: 'sprites', largeWindow: 'sprites', vent: 'sprites',
  roofMaterial: 'materials', ridgeMaterial: 'materials', roofEdgeMaterial: 'materials',
  wall: 'materials', gableFill: 'materials',
  frame: 'materials', foundation: 'materials', trim: 'materials',
  rake: 'geometry', eave: 'geometry', ridge: 'geometry',
} as const;

type AppearanceAssets = {
  geometry: { id: string }[];
  materials: { id: string; category: string }[];
  sprites: { id: string; placement: string }[];
};

export function availableKitPieces(assets: AppearanceAssets, field: keyof typeof pieceCatalogs) {
  const catalog = pieceCatalogs[field];
  if (field === 'roofMaterial' || field === 'ridgeMaterial')
    return assets.materials.filter(({ category }) => category === 'roof');
  return catalog === 'sprites'
    ? assets.sprites.filter(({ placement }) => placement === 'wall')
    : assets[catalog];
}

export function appearanceProblems(appearance: KitAppearance, assets: AppearanceAssets) {
  return Object.entries(appearance.pieces).flatMap(([field, id]) => {
    if (!id) return [];
    const found = availableKitPieces(assets, field as keyof typeof pieceCatalogs)
      .some((entry) => entry.id === id);
    return found ? [] : [`Appearance field ${field} references missing ${id}.`];
  });
}

export function initialKitAppearance(assets: AppearanceAssets): KitAppearance {
  const pieces = { ...defaultKitAppearance.pieces };
  for (const field of Object.keys(pieces) as (keyof typeof pieces)[])
    if (!availableKitPieces(assets, field).some(({ id }) => id === pieces[field])) pieces[field] = '';
  if (!pieces.smallWindow && availableKitPieces(assets, 'smallWindow').some(({ id }) => id === 'window_small'))
    pieces.smallWindow = 'window_small';
  return { ...defaultKitAppearance, pieces };
}
