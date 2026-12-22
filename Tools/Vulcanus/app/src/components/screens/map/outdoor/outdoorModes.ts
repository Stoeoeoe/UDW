import type { Layer, Map as GameMap, Path } from '../../../../types/schema';
import { createEmptyWaterMask } from '../../../../lib/waterMask';
import { createWaterBody, getWaterTypeOptions } from '../../../../lib/waterBodies';
import { createElevationLayer, createFlatRelief } from '../../../../lib/mapElevation';
import { DEFAULT_TILE_SIZE } from '../../../../config/constants';
import { useEditorStore } from '../../../../store/useEditorStore';
import type { ToolSlice } from '../../../../store/slices/toolSlice';

export type OutdoorMode = ToolSlice['outdoorMode'];
export type OutdoorPlaceTab = ToolSlice['outdoorPlaceTab'];

export function isOutdoorMap(map: GameMap | null | undefined): boolean {
  if (!map) return false;
  if (map.format) return map.format === 'outdoor';
  return map.metadata?.locationType !== 'Indoor';
}

export function isRoadPath(path: Path): boolean {
  return path.tags.includes('island-road') && path.tags.some((tag) => tag.startsWith('surface:'));
}

export function roadSurfaceId(path: Path): string {
  return path.tags.find((tag) => tag.startsWith('surface:'))?.slice('surface:'.length) ?? 'dirt';
}

export function setRoadSurfaceTags(
  path: Path,
  surfaceId: string,
  options?: { patchy?: boolean; fadesIn?: boolean; fadesOut?: boolean },
): string[] {
  const base = path.tags.filter(
    (tag) =>
      tag !== 'island-road' &&
      !tag.startsWith('surface:') &&
      tag !== 'look:patchy' &&
      tag !== 'fades-in' &&
      tag !== 'fades-out',
  );
  const next = ['island-road', `surface:${surfaceId}`, ...base];
  const patchy = options?.patchy ?? path.tags.includes('look:patchy');
  const fadesIn = options?.fadesIn ?? path.tags.includes('fades-in');
  const fadesOut = options?.fadesOut ?? path.tags.includes('fades-out');
  if (patchy) next.push('look:patchy');
  if (fadesIn) next.push('fades-in');
  if (fadesOut) next.push('fades-out');
  return next;
}

/**
 * Ensures the semantic backing layer exists for an outdoor mode (without exposing layer management
 * in the UI) and activates the matching default tool.
 */
export function activateOutdoorMode(mode: OutdoorMode): void {
  const state = useEditorStore.getState();
  const map = state.currentMap;
  if (!map) return;

  const ensureLayer = (kind: Layer['kind'], create: () => Layer): string => {
    const existing = useEditorStore.getState().currentMap?.layers.find((layer) => layer.kind === kind);
    if (existing) return existing.id;
    const layer = create();
    useEditorStore.getState().addLayer(layer);
    return layer.id;
  };

  state.setOutdoorMode(mode);

  switch (mode) {
    case 'select': {
      state.setActiveTool('select');
      break;
    }
    case 'terrace': {
      if (!map.relief) {
        const layer = createElevationLayer(map.layers);
        useEditorStore.getState().addLayer(layer);
        useEditorStore
          .getState()
          .commitElevation(map.id, layer.id, createFlatRelief(map.width, map.height), createFlatRelief(map.width, map.height));
        state.selectLayer(layer.id);
      } else {
        const id = ensureLayer('elevation', () => createElevationLayer(map.layers));
        state.selectLayer(id);
      }
      state.setActiveTool('elevationBrush');
      break;
    }
    case 'rock': {
      if (!map.relief) {
        const layer = createElevationLayer(map.layers);
        useEditorStore.getState().addLayer(layer);
        useEditorStore
          .getState()
          .commitElevation(map.id, layer.id, createFlatRelief(map.width, map.height), createFlatRelief(map.width, map.height));
        state.selectLayer(layer.id);
      } else {
        const id = ensureLayer('elevation', () => createElevationLayer(map.layers));
        state.selectLayer(id);
      }
      state.setActiveTool('elevationMountain');
      break;
    }
    case 'ground': {
      const ground = map.layers.find((layer) => layer.kind === 'terrain' && layer.groundWeights)
        ?? map.layers.find((layer) => layer.kind === 'terrain');
      if (ground) state.selectLayer(ground.id);
      state.setDrawMode('point');
      state.setActiveTool('terrain');
      if (!state.selectedTerrainId && state.terrainTypes.length > 0) {
        state.setSelectedTerrain(state.terrainTypes[0].id);
      }
      break;
    }
    case 'water': {
      const tileSize = state.project?.tileSize ?? DEFAULT_TILE_SIZE;
      const waterTypes = getWaterTypeOptions(state.tileMetadataDefinitions);
      const id = ensureLayer('water', () => ({
        id: 'water',
        name: 'Water',
        kind: 'water',
        visible: true,
        locked: false,
        opacity: 1,
        zOrder: 2,
        waterBodies: [createWaterBody(`water-${Date.now()}`, 'Pond 1', waterTypes[0] ?? 'Lake_1')],
        waterMask: createEmptyWaterMask(map.width * tileSize, map.height * tileSize),
      }));
      state.selectLayer(id);
      const waterLayer = useEditorStore.getState().currentMap?.layers.find((layer) => layer.id === id);
      if (waterLayer?.waterBodies?.length && !useEditorStore.getState().selectedWaterBodyId) {
        state.selectWaterBody(waterLayer.waterBodies[0].id);
      }
      state.setActiveTool('waterBrush');
      break;
    }
    case 'roads': {
      const roads = (map.spatialPrimitives?.paths ?? []).filter(isRoadPath);
      if (!state.selectedRoadId && roads.length > 0) {
        state.selectRoad(roads[0].id);
      }
      state.setActiveTool('select');
      break;
    }
    case 'place': {
      activateOutdoorPlaceTab(state.outdoorPlaceTab);
      break;
    }
  }
}

export function activateOutdoorPlaceTab(tab: OutdoorPlaceTab): void {
  const state = useEditorStore.getState();
  const map = state.currentMap;
  if (!map) return;

  state.setOutdoorPlaceTab(tab);

  const ensureLayer = (kind: Layer['kind'], create: () => Layer): string => {
    const existing = useEditorStore.getState().currentMap?.layers.find((layer) => layer.kind === kind);
    if (existing) return existing.id;
    const layer = create();
    useEditorStore.getState().addLayer(layer);
    return layer.id;
  };

  switch (tab) {
    case 'buildings': {
      const id = ensureLayer('building', () => ({
        id: 'buildings',
        name: 'Buildings',
        kind: 'building',
        visible: true,
        locked: false,
        opacity: 1,
        zOrder: 4,
        buildings: [],
      }));
      state.selectLayer(id);
      state.setActiveTool('buildingPlace');
      break;
    }
    case 'objects': {
      const id = ensureLayer('object', () => ({
        id: 'objects',
        name: 'Objects',
        kind: 'object',
        visible: true,
        locked: false,
        opacity: 1,
        zOrder: 3,
        objectInstances: [],
      }));
      state.selectLayer(id);
      state.setActiveTool('objectPlace');
      break;
    }
    case 'entities': {
      const id = ensureLayer('entity', () => ({
        id: 'entities',
        name: 'Entities',
        kind: 'entity',
        visible: true,
        locked: false,
        opacity: 1,
        zOrder: 5,
        entities: [],
      }));
      state.selectLayer(id);
      state.setActiveTool('entityPlace');
      break;
    }
    case 'stamps': {
      const id = ensureLayer('stamp', () => ({
        id: 'stamps',
        name: 'Stamps',
        kind: 'stamp',
        visible: true,
        locked: false,
        opacity: 1,
        zOrder: 1,
        stamps: [],
      }));
      state.selectLayer(id);
      state.setActiveTool('stampPlace');
      break;
    }
    case 'markers': {
      const id = ensureLayer('navigation', () => ({
        id: 'navigation',
        name: 'Navigation',
        kind: 'navigation',
        visible: true,
        locked: false,
        opacity: 1,
        zOrder: 9999,
      }));
      state.selectLayer(id);
      state.setActiveTool('anchorPlace');
      break;
    }
  }
}
