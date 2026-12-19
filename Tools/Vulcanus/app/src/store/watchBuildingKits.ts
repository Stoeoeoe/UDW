import type { BuildingKit } from '../types/building';
import { useEditorStore } from './useEditorStore';
import { useResolvedKitsStore } from './useResolvedKitsStore';

/**
 * Keeps resolved kits in step with their source manifests and the material library. Returns the cleanup, for
 * a React effect.
 */
export function watchBuildingKits(): () => void {
  const sync = (kits: BuildingKit[], materialsChanged = false) => {
    const resolved = useResolvedKitsStore.getState();
    const { materials } = useEditorStore.getState();
    for (const kit of kits)
      if (materialsChanged || resolved.sources[kit.id] !== kit.source) void resolved.resolve(kit, materials);
    const ids = new Set(kits.map((kit) => kit.id));
    const stale = Object.keys(resolved.kits).filter((id) => !ids.has(id));
    if (stale.length)
      useResolvedKitsStore.setState((state) => ({
        kits: Object.fromEntries(Object.entries(state.kits).filter(([id]) => ids.has(id))),
        sources: Object.fromEntries(Object.entries(state.sources).filter(([id]) => ids.has(id))),
      }));
  };
  sync(useEditorStore.getState().buildingKits);
  const unsubscribe = useEditorStore.subscribe((state, previous) => {
    if (state.projectPath !== previous.projectPath) useResolvedKitsStore.getState().reset();
    if (state.materials !== previous.materials) sync(state.buildingKits, true);
    else if (state.buildingKits !== previous.buildingKits) sync(state.buildingKits);
  });

  if (!('ipcRenderer' in window)) return unsubscribe;
  const onAssetChanged = (_event: unknown, payload: { relativePath: string }) => {
    const { buildingKits, materials } = useEditorStore.getState();
    // A library texture is laid by every kit, so each kit reloads and redraws with the new art.
    const texture = materials.some(({ texture }) => texture === payload.relativePath);
    const resolved = useResolvedKitsStore.getState();
    // So is a kit with a piece painted in the saved texture.
    const painted = (id: string) => {
      const entry = resolved.kits[id];
      return entry?.status === 'ready' && entry.kit.geometry.some(({ texture }) => texture === payload.relativePath);
    };
    for (const kit of buildingKits)
      if (texture || kit.source === payload.relativePath || painted(kit.id)) void resolved.resolve(kit, materials);
    // A saved Blender file exports its pieces once for its manifest, however many kits share it.
    const exported = new Set(buildingKits.flatMap(({ id, source }) => {
      const entry = resolved.kits[id];
      return entry?.status === 'ready' && entry.kit.blend === payload.relativePath ? [source] : [];
    }));
    for (const source of exported) void resolved.exportPieces(source);
  };
  window.ipcRenderer.on('app:asset-changed', onAssetChanged);
  return () => {
    unsubscribe();
    window.ipcRenderer.off('app:asset-changed', onAssetChanged);
  };
}
