import type { BuildingMassing } from '../../types/building';
import type { KitAppearance } from './kitAppearance';
import { nextMassingId } from './massingEdit';

type Module = KitAppearance['modules'][number];
type Feature = NonNullable<BuildingMassing['features']>[number];

/**
 * The massing with the feature's module stamped in at its position: a block and the module's windows, each carrying the
 * feature's ID so they are replaced together. The feature is added, or updated when its ID is already placed.
 */
export function stampFeature(massing: BuildingMassing, module: Module, feature: Feature): BuildingMassing {
  const { id, x, y } = feature;
  const { width, depth, storeys, height, roof, windows } = module;
  const features = massing.features ?? [];
  return {
    ...massing,
    features: features.some((entry) => entry.id === id)
      ? features.map((entry) => entry.id === id ? feature : entry) : [...features, feature],
    blocks: [...massing.blocks.filter((block) => block.feature !== id), { id, x, y, width, depth, storeys, ...(height === undefined ? {} : { height }), roof, feature: id }],
    windows: [...(massing.windows ?? []).filter((window) => window.feature !== id),
      ...windows.map(({ id: windowId, x: dx, y: dy, ...window }) => ({
        id: `${id}-${windowId}`, x: x + dx, y: y + dy, ...window, feature: id }))],
  };
}

/** The massing without the feature, its block and its windows. */
export function withoutFeature(massing: BuildingMassing, id: string): BuildingMassing {
  return {
    ...massing,
    features: (massing.features ?? []).filter((feature) => feature.id !== id),
    blocks: massing.blocks.filter((block) => block.feature !== id),
    windows: (massing.windows ?? []).filter((window) => window.feature !== id),
  };
}

/** A new feature of the module, placed against the south side of the first block. */
export function withFeature(massing: BuildingMassing, module: Module): { massing: BuildingMassing; id: string } {
  const id = nextMassingId(module.id, massing.features ?? []);
  const [first] = massing.blocks;
  return { massing: stampFeature(massing, module, { id, module: module.id, x: first.x, y: first.y + first.depth }), id };
}
