import { useEditorStore } from '../../store/useEditorStore';
import { useResolvedKitsStore } from '../../store/useResolvedKitsStore';
import { pieceCatalogs } from './kitAppearance';

/** The names of the kits, buildings and materials that lay or name the material `id`. */
export function materialUsers(id: string): string[] {
  const { buildingKits, buildings, materials } = useEditorStore.getState();
  const resolved = useResolvedKitsStore.getState().kits;
  const kits = buildingKits.filter((kit) => {
    const appearance = kit.appearance;
    const named = appearance && (
      Object.entries(appearance.pieces).some(([slot, value]) =>
        pieceCatalogs[slot as keyof typeof pieceCatalogs] === 'materials' && value === id) ||
      appearance.roof.wearMaterials.includes(id));
    const state = resolved[kit.id];
    const pieces = state?.status === 'ready' && state.kit.geometry.some(({ material }) => material === id);
    return named || pieces;
  });
  const houses = buildings.filter(({ roof, floors }) =>
    roof.material === id || floors.some(({ rooms }) => rooms.some(({ floor, wall }) => floor === id || wall === id)));
  const caps = materials.filter(({ ridgeCap }) => ridgeCap === id);
  return [...kits, ...houses, ...caps].map(({ name }) => name);
}
