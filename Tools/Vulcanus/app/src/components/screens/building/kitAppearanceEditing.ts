import { useState } from 'react';
import { appearanceSchema, type KitAppearance } from '../../../lib/buildings/kitAppearance';

export const fieldNames: Record<string, string> = {
  x: 'Direction X', y: 'Direction Y', z: 'Direction Z',
  beamPixels: 'Beam shadow depth (pixels)', sillPixels: 'Sill shadow depth (pixels)',
  sidePixels: 'Side and reveal shadow width (pixels)',
  ridgeMaterial: 'Ridge cap material', gableFill: 'Gable material', frame: 'Frame and wall beam material', lintel: 'Window lintel material',
  cornerPost: 'Corner post material',
  foundation: 'Foundation material', trim: 'Sill material', rake: 'Rake board piece', eave: 'Eave trim piece',
  ridge: 'Ridge cap piece', ridgeProfile: 'Ridge cap profile', saddleProfile: 'Thatch saddle profile',
  rollProfile: 'Thatch roll profile', doorSurround: 'Door surround piece', windowSurround: 'Window surround piece', railing: 'Court railing piece', merlon: 'Merlon piece', roofMaterial: 'Default roof material', wall: 'Exterior wall material',
  rearRake: 'Rear rake boards', kinds: 'Roof kinds',
  shadeVariation: 'Roof shade variation (%)',
  mossAmount: 'Moss amount (0–1)', chipAmount: 'Chipped tile amount (0–1)',
  fineWear: 'Fine surface wear (0–1)',
  wearMaterials: 'Materials with roof wear',
  frieze: 'Frieze material',
  door: 'Door sprite or painted door', smallWindow: 'Small window sprite', window: 'Medium window sprite',
  largeWindow: 'Large window sprite', vent: 'Gable vent sprite', beamEnd: 'Beam end sprite', acroterion: 'Gable apex ornament', glazedWindow: 'Glazed window sprite (replaces the window)',
  ornateDoor: 'Ornate door sprite or painted door (replaces the door)',
  boundOutline: 'Outer bound outline colour', boundColor: 'Outer bound band colour', boundPixels: 'Outer bound width (pixels)',
  propShadowColor: 'Furniture shadow colour', propShadowOpacity: 'Furniture shadow opacity',
  propShadowX: 'Furniture shadow offset X (pixels)', propShadowY: 'Furniture shadow offset Y (pixels)',
  propContactOpacity: 'Furniture contact shadow opacity',
  wainscotHeight: 'Inside wainscot height (tiles)',
  backWallHeight: 'Inside back wall height (tiles)',
  borderColor: 'Wall top border colour',
  borderLineColor: 'Wall top border inner line colour',
  borderOutlineColor: 'Wall top border outline colour',
  wainscot: 'Inside wainscot material',
  stairs: 'Stairs material',
  deck: 'Flat roof deck material',
  merlonSides: 'Merlons on side and back parapets',
  innerOutline: 'Lines inside the house',
  inlineShade: 'Inline strength',
};

// Settings that only apply to gable roofs, or only to flat roofs.
const gableOnly = new Set([
  'overhang', 'rearRake', 'lightFace', 'shadeFace', 'underside',
  'ventTint', 'shadeVariation', 'wearMaterials', 'mossAmount', 'chipAmount', 'fineWear',
  'vent', 'roofMaterial', 'ridgeMaterial', 'gableFill', 'rake', 'eave', 'ridge',
  'ridgeProfile', 'saddleProfile', 'rollProfile',
]);
const flatOnly = new Set(['parapetHeight', 'merlonSides', 'deck']);

/** Whether a setting applies to a kit that builds these roof kinds. */
export const appliesToRoofs = (key: string, kinds: readonly string[]) =>
  !(gableOnly.has(key) && kinds.every((kind) => kind === 'flat')) && !(flatOnly.has(key) && !kinds.includes('flat'));

export function labelFor(key: string) {
  const text = key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
  return fieldNames[key] ?? text.charAt(0).toUpperCase() + text.slice(1);
}

export const groupLabels: Record<string, string> = {
  shadows: 'Shadows and contact shading', sun: 'Game-camera sun', ambient: 'Game-camera ambient light',
  bounce: 'Foreground fill', grade: 'Color and outline', roof: 'Roof', facade: 'Façade', pieces: 'Finish assets',
  pieceTags: 'Finish assets by building tag', interior: 'Interior walls and furniture shadows',
  orbitSun: 'Orbit key light', orbitAmbient: 'Orbit ambient light',
};

/**
 * Applies an edited appearance when it is valid, and keeps the reason when it is not. `apply` returns whether the
 * edit was taken, so a field can restore what it showed.
 */
export function useAppearanceEditing(appearance: KitAppearance, onChange: (appearance: KitAppearance) => void) {
  const [error, setError] = useState('');
  const apply = (draft: KitAppearance, label: string) => {
    const result = appearanceSchema.safeParse(draft);
    setError(result.success ? '' : `${label}. ${result.error.issues[0].message}`);
    if (result.success) onChange(result.data);
    return result.success;
  };
  type Group = Exclude<keyof KitAppearance, 'adornments' | 'members' | 'bays' | 'modules'>;
  const change = (group: Group, key: string, value: string | number | boolean | string[]) =>
    apply({ ...appearance, [group]: { ...appearance[group], [key]: value } }, labelFor(key));
  return { error, apply, change };
}
