import { castDraft, original } from 'immer';
import { StateCreator } from 'zustand';
import { Layer, MapRelief, Variation } from '../../types/schema';
import { DEFAULT_TILE_SIZE } from '../../config/constants';
import { createFlatRelief, isBakedCliffCollision, mapCliffCollisions } from '../../lib/mapElevation';
import {
  getPreferredSelectedLayerId,
  syncToolStateForSelectedLayer,
  withHistorySuppressed,
} from '../storeHelpers';
import type { EditorStore } from '../useEditorStore';

type ImmerStateCreator<T> = StateCreator<
  EditorStore,
  [['zustand/immer', never], ['zustand/devtools', never]],
  [],
  T
>;

export interface LayerSlice {
  selectedLayerId: string | null;

  addLayer: (layer: Layer) => void;
  removeLayer: (layerId: string) => void;
  updateLayer: (layerId: string, updates: Partial<Layer>) => void;
  reorderLayer: (layerId: string, newZOrder: number) => void;
  toggleLayerVisibility: (layerId: string) => void;
  selectLayer: (layerId: string) => void;
  commitElevation: (mapId: string, layerId: string, previous: MapRelief, next: MapRelief) => void;

  setActiveVariation: (variationId: string | null) => void;
  addVariation: (variation: Variation) => void;
  updateVariation: (id: string, updates: Partial<Variation>) => void;
  removeVariation: (id: string) => void;
}

export const createLayerSlice: ImmerStateCreator<LayerSlice> = (set) => ({
  selectedLayerId: null,

  addLayer: (layer) =>
    set((state) => {
      const map = state.currentMap;
      if (!map) return;
      if (layer.kind === 'elevation') {
        if (map.relief) return;
        map.relief = createFlatRelief(map.width, map.height);
      }
      map.layers.push(castDraft(layer));
    }),

  removeLayer: (layerId) =>
    set((state) => {
      const map = state.currentMap;
      if (!map) return;
      const removesElevation = map.layers.some((layer) => layer.id === layerId && layer.kind === 'elevation');
      if (removesElevation) {
        delete map.relief;
        const spatial = map.spatialPrimitives;
        if (spatial?.collisions) spatial.collisions = spatial.collisions.filter((c) => !isBakedCliffCollision(c));
      }
      map.layers = map.layers.filter((l) => l.id !== layerId);
      if (removesElevation && state.selectedLayerId === layerId) {
        state.selectedLayerId = getPreferredSelectedLayerId(map);
        syncToolStateForSelectedLayer(state, { forceDefault: true });
      }
    }),

  commitElevation: (mapId, layerId, previous, next) =>
    set((state) => {
      const map = state.currentMap;
      if (map?.id !== mapId || !map.relief ||
        !map.layers.some((layer) => layer.id === layerId && layer.kind === 'elevation' && layer.visible && !layer.locked)) return;
      // A stroke begun before an undo or a document replacement belongs to the old relief.
      if (original(map.relief) !== previous) return;
      map.relief = castDraft(next);
      const spatial = map.spatialPrimitives;
      if (!spatial) return;
      const collisions = spatial.collisions ?? [];
      if (!collisions.some(isBakedCliffCollision) &&
        !spatial.anchors?.some((anchor) => anchor.tags?.includes('island-landing'))) return;
      spatial.collisions = [
        ...collisions.filter((c) => !isBakedCliffCollision(c)),
        ...mapCliffCollisions(next, map.width, map.height, state.project?.tileSize ?? DEFAULT_TILE_SIZE),
      ];
    }),

  updateLayer: (layerId, updates) =>
    set((state) => {
      const layer = state.currentMap?.layers.find((l) => l.id === layerId);
      if (layer) {
        const kindChanged = updates.kind !== undefined && updates.kind !== layer.kind;
        Object.assign(layer, updates);
        if (kindChanged && state.selectedLayerId === layerId) {
          syncToolStateForSelectedLayer(state, { forceDefault: true });
        }
        if (updates.zOrder !== undefined && state.currentMap) {
          state.currentMap.layers.sort((a, b) => a.zOrder - b.zOrder);
        }
      }
    }),

  reorderLayer: (layerId, newZOrder) =>
    set((state) => {
      if (!state.currentMap) return;
      const layer = state.currentMap.layers.find((l) => l.id === layerId);
      if (layer) {
        layer.zOrder = newZOrder;
        state.currentMap.layers.sort((a, b) => a.zOrder - b.zOrder);
      }
    }),

  toggleLayerVisibility: (layerId) =>
    set((state) => {
      const layer = state.currentMap?.layers.find((l) => l.id === layerId);
      if (layer) layer.visible = !layer.visible;
    }),

  selectLayer: (layerId) =>
    set((state) => {
      const prevKind = state.currentMap?.layers.find((l) => l.id === state.selectedLayerId)?.kind;
      const nextKind = state.currentMap?.layers.find((l) => l.id === layerId)?.kind;
      state.selectedLayerId = layerId;
      syncToolStateForSelectedLayer(state, { forceDefault: prevKind !== nextKind });
    }),

  setActiveVariation: (variationId) =>
    withHistorySuppressed(
      () =>
        set((state) => {
          state.activeVariationId = variationId;
        }),
      { clearHistory: true },
    ),

  addVariation: (variation) =>
    set((state) => {
      if (!state.currentMap) return;
      if (!state.currentMap.variations) state.currentMap.variations = [];
      state.currentMap.variations.push(castDraft(variation));
    }),

  updateVariation: (id, updates) =>
    set((state) => {
      const variation = state.currentMap?.variations?.find((v) => v.id === id);
      if (variation) Object.assign(variation, updates);
    }),

  removeVariation: (id) =>
    set((state) => {
      if (!state.currentMap) return;
      state.currentMap.variations = state.currentMap.variations?.filter((v) => v.id !== id);
      if (state.activeVariationId === id) state.activeVariationId = null;
    }),
});
