import type { EditorSliceCreator } from '../editorSliceCreator';
import { createStampInstanceId, type StampSource } from '../../lib/mapStamps';

/** Stamps placed on the current map's stamp layers. Placement edits the base map only, like buildings. */
export interface MapStampSlice {
  selectedStampInstanceId: string | null;
  selectStampInstance: (id: string | null) => void;
  /** Places the stamp with its north-west tile on (x, y) and selects it. */
  placeStamp: (layerId: string, source: StampSource, x: number, y: number) => void;
  moveStamp: (layerId: string, instanceId: string, x: number, y: number) => void;
  removeStamp: (layerId: string, instanceId: string) => void;
}

export const createMapStampSlice: EditorSliceCreator<MapStampSlice> = (set) => ({
  selectedStampInstanceId: null,

  selectStampInstance: (id) =>
    set((state) => {
      state.selectedStampInstanceId = id;
    }),

  placeStamp: (layerId, source, x, y) =>
    set((state) => {
      const layer = state.currentMap!.layers.find((entry) => entry.id === layerId)!;
      if (layer.locked || state.activeVariationId) return;
      const id = createStampInstanceId();
      (layer.stamps ??= []).push({ id, ...source, x, y });
      state.selectedStampInstanceId = id;
    }),

  moveStamp: (layerId, instanceId, x, y) =>
    set((state) => {
      const layer = state.currentMap!.layers.find((entry) => entry.id === layerId)!;
      const instance = layer.stamps!.find((entry) => entry.id === instanceId)!;
      if (layer.locked || state.activeVariationId || (instance.x === x && instance.y === y)) return;
      instance.x = x;
      instance.y = y;
    }),

  removeStamp: (layerId, instanceId) =>
    set((state) => {
      const layer = state.currentMap!.layers.find((entry) => entry.id === layerId)!;
      if (layer.locked || state.activeVariationId) return;
      layer.stamps = layer.stamps!.filter((entry) => entry.id !== instanceId);
      if (state.selectedStampInstanceId === instanceId) state.selectedStampInstanceId = null;
    }),
});
