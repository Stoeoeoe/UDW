import { current, isDraft } from 'immer';
import type { EditorSliceCreator } from '../editorSliceCreator';
import { createTileRef } from '../../lib/tileUtils';
import { sampleRandomTile } from '../../lib/randomUtils';
import { samplePatternAt } from '../../lib/tileUtils';
import { floodFillCollect } from '../../lib/algorithms';
import {
  createMapObjectInstanceId,
  indexObjects,
  removeObjectInstanceAtTile,
} from '../../lib/mapObjects';
import { createTileReader } from '../../lib/mapUtils';
import { createEmptyStringGrid, isMapCell, prepareTileWrite } from '../storeHelpers';
import { brushGroundWeights, groundWeightsFromTerrain, setTileTerrain, usesGroundWeights } from '../../lib/groundWeights';
import type { GroundWeights, Layer, Map as GameMap } from '../../types/schema';

export interface TilePaintSlice {
  selectedObjectInstanceId: string | null;
  paintTile: (layerId: string, x: number, y: number, tilesetId: string, tileIndex: number) => void;
  paintTilesBatch: (
    layerId: string,
    tiles: Array<{ x: number; y: number; tilesetId: string; tileIndex: number }>,
  ) => void;
  placeObjectInstance: (layerId: string, x: number, y: number, objectId: string) => void;
  removeObjectInstance: (layerId: string, objectInstanceId: string) => void;
  moveObjectInstance: (layerId: string, objectInstanceId: string, x: number, y: number) => void;
  selectObjectInstance: (id: string | null) => void;
  eraseTile: (layerId: string, x: number, y: number) => void;
  eraseTilesBatch: (layerId: string, positions: Array<{ x: number; y: number }>) => void;
  eraseObjectInstanceAt: (layerId: string, x: number, y: number) => void;
  /**
   * One dab of the soft ground brush on an outdoor map's main terrain layer, at a point given in cells; returns the
   * indices of the tiles it changed.
   */
  brushGround: (
    layerId: string,
    centre: { x: number; y: number },
    radius: number,
    terrainId: string,
    strength: number,
  ) => Set<number>;
  paintTerrainDataBatch: (
    layerId: string,
    cells: Array<{ x: number; y: number; terrainId: string | null }>,
  ) => void;
  bucketFillAdvanced: (
    layerId: string,
    startX: number,
    startY: number,
    options: {
      mode: 'stamp' | 'random' | 'erase';
      tilesetId?: string;
      tileIndex?: number;
      tileIndices?: number[];
      pattern?: { pattern: (number | null)[][]; patternW: number; patternH: number };
    },
  ) => void;
}

/** The layer's ground weights; a layer still holding terrainData keeps its ground as weights from its first stroke on. */
function groundWeightsOf(map: GameMap, layer: Layer): GroundWeights {
  if (!layer.groundWeights) {
    layer.groundWeights = groundWeightsFromTerrain(layer.terrainData ?? [], map.width, map.height);
    delete layer.terrainData;
  }
  return layer.groundWeights;
}

export const createTilePaintSlice: EditorSliceCreator<TilePaintSlice> = (set) => ({
  selectedObjectInstanceId: null,

  paintTile: (layerId, x, y, tilesetId, tileIndex) =>
    set((state) => {
      if (state.currentMap)
        prepareTileWrite(state.currentMap, state.activeVariationId, layerId)?.(x, y, createTileRef(tilesetId, tileIndex));
    }),

  paintTilesBatch: (layerId, tiles) =>
    set((state) => {
      if (!state.currentMap) return;
      const write = prepareTileWrite(state.currentMap, state.activeVariationId, layerId);
      if (!write) return;
      for (const { x, y, tilesetId, tileIndex } of tiles)
        write(x, y, createTileRef(tilesetId, tileIndex));
    }),

  placeObjectInstance: (layerId, x, y, objectId) =>
    set((state) => {
      if (!state.currentMap || state.activeVariationId) return;
      const layer = state.currentMap.layers.find((candidate) => candidate.id === layerId);
      if (!layer || layer.locked) return;
      if (!layer.objectInstances) {
        layer.objectInstances = [];
      }
      const objectInstanceId = createMapObjectInstanceId();
      layer.objectInstances.push({ id: objectInstanceId, objectId, x, y });
      delete layer.data;
      state.selectedObjectInstanceId = objectInstanceId;
    }),

  removeObjectInstance: (layerId, objectInstanceId) =>
    set((state) => {
      if (!state.currentMap || state.activeVariationId) return;
      const layer = state.currentMap.layers.find((candidate) => candidate.id === layerId);
      if (!layer || layer.locked || !layer.objectInstances) return;
      layer.objectInstances = layer.objectInstances.filter(
        (instance) => instance.id !== objectInstanceId,
      );
      if (state.selectedObjectInstanceId === objectInstanceId) {
        state.selectedObjectInstanceId = null;
      }
    }),

  moveObjectInstance: (layerId, objectInstanceId, x, y) =>
    set((state) => {
      if (!state.currentMap || state.activeVariationId) return;
      const layer = state.currentMap.layers.find((candidate) => candidate.id === layerId);
      if (!layer || layer.locked || !layer.objectInstances) return;
      const objectInstance = layer.objectInstances.find(
        (instance) => instance.id === objectInstanceId,
      );
      if (!objectInstance) return;
      objectInstance.x = x;
      objectInstance.y = y;
    }),

  selectObjectInstance: (id) =>
    set((state) => {
      state.selectedObjectInstanceId = id;
      if (id !== null) {
        state.selectedEntityId = null;
        state.selectedLinkId = null;
        state.selectedAnchorId = null;
        state.selectedTriggerId = null;
      }
    }),

  eraseTile: (layerId, x, y) =>
    set((state) => {
      if (!state.currentMap) return;
      prepareTileWrite(state.currentMap, state.activeVariationId, layerId)?.(x, y, null);
    }),

  eraseObjectInstanceAt: (layerId, x, y) =>
    set((state) => {
      if (!state.currentMap || state.activeVariationId) return;
      const layer = state.currentMap.layers.find((candidate) => candidate.id === layerId);
      if (!layer || layer.locked) return;
      const hit = removeObjectInstanceAtTile(
        layer,
        x,
        y,
        indexObjects(state.objects),
        state.project?.tileSize ?? 16,
      );
      if (hit && state.selectedObjectInstanceId === hit.id) {
        state.selectedObjectInstanceId = null;
      }
    }),

  eraseTilesBatch: (layerId, positions) =>
    set((state) => {
      if (!state.currentMap) return;
      const write = prepareTileWrite(state.currentMap, state.activeVariationId, layerId);
      if (!write) return;
      for (const { x, y } of positions) write(x, y, null);
    }),

  brushGround: (layerId, centre, radius, terrainId, strength) => {
    let changed = new Set<number>();
    set((state) => {
      const map = state.currentMap!;
      const layer = map.layers.find((entry) => entry.id === layerId)!;
      if (layer.locked || !usesGroundWeights(map, layer)) return;
      const ground = groundWeightsOf(map, layer);
      const known = isDraft(ground) ? current(ground) : ground;
      const brushed = { materials: known.materials.map((entry) => ({ ...entry })) };
      changed = brushGroundWeights(brushed, map.width, map.height, centre, radius, terrainId, strength);
      brushed.materials.forEach((entry, at) => {
        if (known.materials[at]?.weights === entry.weights) return;
        // Frozen, so the store takes the weights as they are instead of walking through every cell.
        Object.freeze(entry.weights);
        ground.materials[at] = entry;
      });
    });
    return changed;
  },

  paintTerrainDataBatch: (layerId, cells) =>
    set((state) => {
      const map = state.currentMap;
      if (!map) return;
      const layer = map.layers.find((l) => l.id === layerId);
      if (!layer || layer.locked) return;
      if (usesGroundWeights(map, layer)) {
        for (const { x, y, terrainId } of cells)
          if (isMapCell(map, x, y)) setTileTerrain(groundWeightsOf(map, layer), map.width, map.height, x, y, terrainId);
        return;
      }
      for (const { x, y, terrainId } of cells) {
        if (!isMapCell(map, x, y)) continue;
        const data = layer.terrainData ??= createEmptyStringGrid(map.width, map.height);
        data[y][x] = terrainId;
      }
    }),

  bucketFillAdvanced: (layerId, startX, startY, options) =>
    set((state) => {
      if (!state.currentMap) return;
      const { currentMap, activeVariationId } = state;
      const { mode, tilesetId, tileIndex, tileIndices, pattern } = options;
      const tileset = tilesetId ? state.tilesets.get(tilesetId) : undefined;
      const write = prepareTileWrite(currentMap, activeVariationId, layerId);
      if (!write || !isMapCell(currentMap, startX, startY)) return;
      const read = createTileReader(currentMap, layerId, activeVariationId);
      const startTile = read(startX, startY);
      const cells = floodFillCollect(
        startX, startY, currentMap.width, currentMap.height,
        (x, y) => read(x, y) === startTile,
      );
      for (const { x, y } of cells) {
        if (mode === 'erase') {
          write(x, y, null);
        } else if (mode === 'random' && tilesetId) {
          const idx = sampleRandomTile(
            tileIndices ?? (tileIndex !== undefined ? [tileIndex] : []),
            tileset,
          );
          if (idx !== null)
            write(x, y, createTileRef(tilesetId, idx));
        } else if (mode === 'stamp' && (tilesetId || pattern)) {
          if (pattern && pattern.patternW > 0 && pattern.patternH > 0) {
            const tileIdx = samplePatternAt(
              {
                pattern: pattern.pattern,
                patternW: pattern.patternW,
                patternH: pattern.patternH,
                minCol: 0,
                minRow: 0,
              },
              startX,
              startY,
              x,
              y,
            );
            if (tileIdx !== null && tilesetId)
              write(x, y, createTileRef(tilesetId, tileIdx));
            else if (tileIdx === null) {
              write(x, y, null);
            }
          } else if (tilesetId && tileIndex !== undefined && tileIndex !== null) {
            write(x, y, createTileRef(tilesetId, tileIndex));
          }
        }
      }
    }),
});
