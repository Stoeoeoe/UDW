import {
  resourceFileKey,
  resourceRegistry,
  resourceSchemaPath,
  normalizeResourceDocument,
} from '../../lib/resourceRegistry';
import { firstFloor, onShownFloor } from '../../lib/mapFloors';
import {
  qualifyResourceId,
  assertUniqueResourceIds,
  LOCAL_ID_PATTERN,
} from '../../lib/resourceIds';
import { castDraft, type Draft } from 'immer';
import type { EditorStore } from '../useEditorStore';
import type { EditorSliceCreator } from '../editorSliceCreator';
import { Anchor, Map as GameMap, LocationLink, Path, type Season } from '../../types/schema';
import { fileSystem } from '../../lib/fileSystem';
import { serializeMap } from '../../lib/mapMigration';
import { exportMapRockIfNeeded } from '../../lib/mapRockExport';
import { DEFAULT_LINK_FACING } from '../../lib/locationLinkUtils';
import { buildLocationConnection, type LocationConnection } from '../../lib/locationConnection';
import { saveMapDebounced } from '../../lib/saveManager';
import {
  addMissingDefinitionLayers,
  createLayersFromDefinitions,
  createDefaultLayer,
  ensureNavigationLayer,
  getPreferredSelectedLayerId,
  choosePreferredSelectedLayerId,
  syncToolStateForSelectedLayer,
  withHistorySuppressed,
} from '../storeHelpers';

async function persistMap(map: GameMap) {
  await fileSystem.saveJson(resourceRegistry.location.folder, resourceFileKey('location', map.id), {
    $schema: resourceSchemaPath('location'),
    ...serializeMap(map),
  });
  await exportMapRockIfNeeded(map);
}
const creatingMaps = new Set<string>();

function activateMap(state: Draft<EditorStore>, map: GameMap) {
  const previous = state.currentMap?.layers.find(({ id }) => id === state.selectedLayerId);
  state.currentMap = castDraft(map);
  state.shownFloor = firstFloor(map);
  state.currentMapPath = `${resourceRegistry.location.folder}/${fileSystem.resolveFilename(resourceRegistry.location.folder, resourceFileKey('location', map.id))}`;
  state.selectedLinkId = null;
  state.selectedAnchorId = null;
  state.selectedTriggerId = null;
  state.selectedObjectInstanceId = null;
  state.selectedBuildingInstanceId = null;
  state.selectedLayerId = choosePreferredSelectedLayerId(
    map, state.selectedLayerId, previous?.name ?? null, previous?.kind ?? null,
  );
  syncToolStateForSelectedLayer(state, { forceDefault: true });
}

function normalizeFacing(facing?: [number, number] | null): [number, number] {
  if (!facing) return DEFAULT_LINK_FACING;
  const [x, y] = facing;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return DEFAULT_LINK_FACING;
  const len = Math.hypot(x, y);
  if (len < 0.0001) return DEFAULT_LINK_FACING;
  return [Number((x / len).toFixed(4)), Number((y / len).toFixed(4))];
}

function ensureAnchorCollection(map: GameMap): Anchor[] {
  if (!map.spatialPrimitives) map.spatialPrimitives = {};
  if (!map.spatialPrimitives.anchors) map.spatialPrimitives.anchors = [];
  return map.spatialPrimitives.anchors;
}

export interface MapSlice {
  maps: GameMap[];
  currentMap: GameMap | null;
  currentMapPath: string | null;
  activeVariationId: string | null;
  /** The floor the map editor shows, for a map with floors; null for a map without them. Not saved. */
  shownFloor: string | null;
  /** The current map as the shown floor shows it; the current map itself when it has no floors. */
  shownMap: GameMap | null;
  setShownFloor: (floor: string) => void;
  /** The season maps are drawn in, through season twin tilesets; null draws the base tilesets. Not saved. */
  previewSeason: Season | null;

  setPreviewSeason: (season: Season | null) => void;
  setCurrentMap: (map: GameMap | null) => void;
  loadMap: (mapId: string) => void;
  createNewMap: (
    name: string,
    width: number,
    height: number,
    tilesetId: string,
    folderPath?: string,
  ) => Promise<void>;
  saveNewMap: (map: GameMap) => Promise<GameMap>;
  /** Saves a generated map under its ID, replacing any map with that ID, such as the island quick test. */
  overwriteMap: (map: GameMap) => Promise<GameMap>;
  updateCurrentMap: (updates: Partial<GameMap>) => void;
  addMap: (map: GameMap) => void;
  deleteMap: (mapId: string) => Promise<void>;
  updateMapFolderPath: (mapId: string, folderPath: string) => Promise<void>;
}

export const createMapSlice: EditorSliceCreator<MapSlice> = (set, get) => ({
  maps: [],
  currentMap: null,
  currentMapPath: null,
  activeVariationId: null,
  shownFloor: null,
  shownMap: null,
  previewSeason: null,

  setShownFloor: (floor) =>
    set((state) => {
      state.shownFloor = floor;
      // Selections on another floor would be hidden.
      state.selectedAnchorId = null;
      state.selectedTriggerId = null;
      state.selectedLinkId = null;
      state.selectedEntityId = null;
      state.selectedEntityIds = new Set();
    }),

  setPreviewSeason: (season) =>
    set((state) => {
      state.previewSeason = season;
    }),
  setCurrentMap: (map) =>
    withHistorySuppressed(
      () =>
        set((state) => {
          if (!map) {
            state.currentMap = null;
            state.currentMapPath = null;
            return;
          }
          const withDefs = addMissingDefinitionLayers(
            normalizeResourceDocument(map, 'location', state.project?.idPrefix),
            state.layerDefinitions,
          );
          activateMap(state, ensureNavigationLayer(withDefs));
          if (state.mapCameras[withDefs.id]) state.camera = { ...state.mapCameras[withDefs.id] };
        }),
      { clearHistory: true },
    ),

  loadMap: (mapId) =>
    withHistorySuppressed(
      () =>
        set((state) => {
          const map = state.maps.find((m) => m.id === mapId);
          if (!map) return;

          if (state.currentMap) {
            state.mapCameras = state.mapCameras || {};
            state.mapCameras[state.currentMap.id] = { ...state.camera };
          }

          state.activeVariationId = null;
          state.selectedEntityId = null;
          state.selectedEntityIds = new Set();
          state.camera = state.mapCameras[mapId]
            ? { ...state.mapCameras[mapId] }
            : { x: 0, y: 0, zoom: 1.5 };
          activateMap(state, ensureNavigationLayer(map));
        }),
      { clearHistory: true },
    ),

  createNewMap: async (name, width, height, tilesetId, folderPath = '') => {
    const id = qualifyResourceId(
      name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-'),
      get().project?.idPrefix,
    );
    const layerDefs = get().layerDefinitions;
    const definedLayers = createLayersFromDefinitions(layerDefs, width, height);
    const baseLayers =
      definedLayers.length > 0 ? definedLayers : [createDefaultLayer(width, height)];

    const rawMap: GameMap = {
      version: 1,
      id,
      name,
      width,
      height,
      baseTilesetId: tilesetId,
      tilesetRefs: [tilesetId],
      layers: baseLayers,
      entities: [],
      folderPath: folderPath.trim() || undefined,
    };
    await get().saveNewMap(rawMap);
  },

  saveNewMap: async (rawMap) => {
    const { projectPath, project, maps, layerDefinitions } = get();
    const newMap = ensureNavigationLayer(
      addMissingDefinitionLayers(
        normalizeResourceDocument(rawMap, 'location', project?.idPrefix),
        layerDefinitions,
      ),
    );
    assertUniqueResourceIds([...maps, newMap]);
    const key = `${projectPath}:${newMap.id}`;
    if (creatingMaps.has(key)) throw new Error(`Map ${newMap.id} is already being created.`);
    creatingMaps.add(key);
    try {
      await persistMap(newMap);
      if (get().projectPath !== projectPath) return newMap;
      withHistorySuppressed(
        () =>
          set((state) => {
            state.maps.push(castDraft(newMap));
            state.currentMap = castDraft(newMap);
            state.currentMapPath = `${resourceRegistry.location.folder}/${fileSystem.resolveFilename(resourceRegistry.location.folder, resourceFileKey('location', newMap.id))}`;
            state.activeVariationId = null;
            state.selectedLinkId = null;
            state.selectedAnchorId = null;
            state.selectedLayerId = getPreferredSelectedLayerId(newMap);
            syncToolStateForSelectedLayer(state, { forceDefault: true });
          }),
        { clearHistory: true },
      );
      return newMap;
    } finally {
      creatingMaps.delete(key);
    }
  },

  overwriteMap: async (rawMap) => {
    const { projectPath, project, maps, layerDefinitions } = get();
    const map = ensureNavigationLayer(
      addMissingDefinitionLayers(
        normalizeResourceDocument(rawMap, 'location', project?.idPrefix),
        layerDefinitions,
      ),
    );
    assertUniqueResourceIds([...maps.filter(({ id }) => id !== map.id), map]);
    await persistMap(map);
    if (get().projectPath !== projectPath) return map;
    withHistorySuppressed(
      () =>
        set((state) => {
          const index = state.maps.findIndex(({ id }) => id === map.id);
          if (index >= 0) state.maps[index] = castDraft(map);
          else state.maps.push(castDraft(map));
          if (state.currentMap?.id === map.id) state.currentMap = castDraft(map);
        }),
      { clearHistory: true },
    );
    return map;
  },

  addMap: (map) =>
    set((state) => {
      state.currentMap = castDraft(
        normalizeResourceDocument(map, 'location', state.project?.idPrefix),
      );
    }),

  updateCurrentMap: (updates) =>
    set((state) => {
      if (!state.currentMap) return;
      Object.assign(
        state.currentMap,
        normalizeResourceDocument(
          { ...state.currentMap, ...updates, id: state.currentMap.id },
          'location',
          state.project?.idPrefix,
        ),
      );

      if (updates.baseTilesetId && !state.currentMap.tilesetRefs.includes(updates.baseTilesetId)) {
        state.currentMap.tilesetRefs.unshift(updates.baseTilesetId);
      }

      if (updates.baseTilesetId && !state.activeVariationId) {
        state.activeTilesetId = updates.baseTilesetId;
      }
    }),

  deleteMap: async (mapId) => {
    // Remove links pointing to the deleted map from all other maps, persist,
    // and update state.
    const affectedMaps: GameMap[] = get()
      .maps.filter((m) => m.id !== mapId)
      .map((m) => ({
        ...m,
        locationLinks: (m.locationLinks ?? []).filter((l) => l.targetMapId !== mapId),
      }))
      .filter((m, idx) => {
        const original = get().maps.filter((x) => x.id !== mapId)[idx];
        return (original.locationLinks?.length ?? 0) !== (m.locationLinks?.length ?? 0);
      });

    await fileSystem.deleteJson(
      resourceRegistry.location.folder,
      resourceFileKey('location', mapId),
    );
    for (const updated of affectedMaps) {
      await persistMap(updated);
    }

    withHistorySuppressed(
      () =>
        set((state) => {
          for (const updated of affectedMaps) {
            const idx = state.maps.findIndex((m) => m.id === updated.id);
            if (idx !== -1) state.maps[idx] = castDraft(updated);
            if (state.currentMap?.id === updated.id) {
              state.currentMap = castDraft(updated);
            }
          }

          state.maps = state.maps.filter((m) => m.id !== mapId);

          if (state.currentMap?.id === mapId) {
            if (state.maps.length > 0) {
              state.currentMap = castDraft(state.maps[0]);
              state.currentMapPath = `${resourceRegistry.location.folder}/${fileSystem.resolveFilename(resourceRegistry.location.folder, resourceFileKey('location', state.maps[0].id))}`;
              state.activeVariationId = null;
              state.selectedLayerId = getPreferredSelectedLayerId(state.maps[0]);
              syncToolStateForSelectedLayer(state, { forceDefault: true });
            } else {
              state.currentMap = null;
              state.currentMapPath = null;
              state.activeVariationId = null;
              state.selectedLayerId = null;
            }
          }
        }),
      { clearHistory: true },
    );
  },

  updateMapFolderPath: async (mapId, folderPath) => {
    let updatedMap: GameMap | null = null;
    set((state) => {
      const idx = state.maps.findIndex((m) => m.id === mapId);
      if (idx < 0) return;
      const merged = { ...state.maps[idx], folderPath } as GameMap;
      updatedMap = merged;
      state.maps[idx] = castDraft(merged);
      if (state.currentMap?.id === mapId) {
        state.currentMap = castDraft(merged);
      }
    });
    const map = updatedMap ?? get().maps.find((m) => m.id === mapId);
    if (map) await persistMap(map);
  },
});

// ============================================================================
// Location link + anchor actions
// ============================================================================

export interface LocationLinkSlice {
  selectedLinkId: string | null;
  selectedAnchorId: string | null;
  connectionWizard: { triggerId?: string } | null;
  openConnectionWizard: (triggerId?: string) => void;
  closeConnectionWizard: () => void;
  createLocationConnection: (draft: LocationConnection) => void;

  addAnchor: (anchor: Anchor) => void;
  updateAnchor: (id: string, updates: Partial<Anchor>, skipSave?: boolean) => void;
  removeAnchor: (id: string) => void;
  /** Changes an anchor's ID and every location link that targets it. Returns an error message, or null on success. */
  renameAnchor: (id: string, newId: string) => string | null;
  selectAnchor: (id: string | null) => void;
  addLocationLink: (link: LocationLink) => void;
  updateLocationLink: (id: string, updates: Partial<LocationLink>, skipSave?: boolean) => void;
  removeLocationLink: (id: string) => void;
  selectLink: (id: string | null) => void;
  /** Adds an anchor to any loaded map, open or not, such as from the routine editor. */
  addMapAnchor: (mapId: string, anchor: Anchor) => void;
  updateMapAnchor: (
    mapId: string,
    anchorId: string,
    updates: Partial<Anchor>,
    skipSave?: boolean,
  ) => void;
  addRoadPath: (road: Path) => void;
  updateRoadPath: (roadId: string, updates: Partial<Omit<Path, 'id'>>) => void;
  removeRoadPath: (roadId: string) => void;
}

function upsertMapInState(state: { maps: unknown[]; currentMap: unknown }, updatedMap: GameMap) {
  const maps = state.maps as GameMap[];
  const mapIndex = maps.findIndex((map) => map.id === updatedMap.id);
  if (mapIndex !== -1) {
    maps[mapIndex] = castDraft(updatedMap);
  }

  const currentMap = state.currentMap as GameMap | null;
  if (currentMap?.id === updatedMap.id) {
    state.currentMap = castDraft(updatedMap);
  }
}

export const createLocationLinkSlice: EditorSliceCreator<LocationLinkSlice> = (set, get) => ({
  selectedLinkId: null,
  selectedAnchorId: null,
  connectionWizard: null,
  openConnectionWizard: (triggerId) =>
    set((state) => {
      state.connectionWizard = { triggerId };
    }),
  closeConnectionWizard: () =>
    set((state) => {
      state.connectionWizard = null;
    }),
  createLocationConnection: (draft) => {
    const { currentMap, maps, project } = get();
    if (!currentMap || !project)
      throw new Error('Open a project and map before connecting locations.');
    if (draft.source.mapId !== currentMap.id)
      throw new Error('The source map changed. Reopen the wizard.');
    const result = buildLocationConnection(
      maps.map((map) => (map.id === currentMap.id ? currentMap : map)),
      draft,
      project.tileSize,
    );
    set((state) => {
      for (const map of result.maps) upsertMapInState(state, map);
      state.selectedLinkId = result.linkId;
      state.selectedAnchorId = null;
      state.selectedTriggerId = null;
      state.selectedEntityId = null;
      state.connectionWizard = null;
      state.activeTool = 'select';
      state.selectedLayerId = state.currentMap!.layers.find(
        (layer) => layer.kind === 'navigation',
      )!.id;
    });
    for (const map of result.maps) saveMapDebounced(map);
  },

  addAnchor: (anchor) => {
    set((state) => {
      if (!state.currentMap) return;
      const anchors = ensureAnchorCollection(state.currentMap);
      anchors.push(
        castDraft({
          ...onShownFloor(anchor, state.shownFloor),
          facing: normalizeFacing(anchor.facing ?? DEFAULT_LINK_FACING),
        }),
      );
      state.selectedAnchorId = anchor.id;
      state.selectedLinkId = null;
      state.selectedEntityId = null;
    });
    const { currentMap } = get();
    if (currentMap) saveMapDebounced(currentMap);
  },

  updateAnchor: (id, updates, skipSave = false) => {
    const normalizedUpdates = { ...updates };
    if (normalizedUpdates.facing) {
      normalizedUpdates.facing = normalizeFacing(normalizedUpdates.facing);
    }

    set((state) => {
      if (!state.currentMap) return;
      const anchors = ensureAnchorCollection(state.currentMap);
      const anchor = anchors.find((item) => item.id === id);
      if (!anchor) return;
      Object.assign(anchor, normalizedUpdates);
    });

    if (!skipSave) {
      const { currentMap } = get();
      if (currentMap) saveMapDebounced(currentMap);
    }
  },

  removeAnchor: (id) => {
    set((state) => {
      if (!state.currentMap) return;
      const anchors = ensureAnchorCollection(state.currentMap);
      state.currentMap.spatialPrimitives!.anchors = anchors.filter((anchor) => anchor.id !== id);
      // Drop links that lose their target anchor.
      if (state.currentMap.locationLinks) {
        state.currentMap.locationLinks = state.currentMap.locationLinks.filter(
          (link) => link.targetAnchorId !== id,
        );
      }
      if (state.selectedAnchorId === id) state.selectedAnchorId = null;
    });
    // Cascade: drop links in other maps whose targetAnchorId references this anchor on this map.
    const { currentMap, maps } = get();
    if (currentMap) {
      for (const otherMap of maps) {
        if (otherMap.id === currentMap.id) continue;
        const filtered = (otherMap.locationLinks ?? []).filter(
          (link) => !(link.targetMapId === currentMap.id && link.targetAnchorId === id),
        );
        if (filtered.length !== (otherMap.locationLinks?.length ?? 0)) {
          const updated: GameMap = { ...otherMap, locationLinks: filtered };
          set((state) => {
            upsertMapInState(state, updated);
          });
          saveMapDebounced(updated);
        }
      }
      saveMapDebounced(currentMap);
    }
  },

  renameAnchor: (id, newId) => {
    if (newId === id) return null;
    if (!LOCAL_ID_PATTERN.test(newId))
      return 'Use lowercase letters, digits, "_", "-" and "."; start and end with a letter or digit.';
    const { currentMap, maps } = get();
    if (!currentMap) return 'No map is open.';
    const anchors = currentMap.spatialPrimitives?.anchors ?? [];
    if (!anchors.some((anchor) => anchor.id === id)) return `Anchor ${id} does not exist.`;
    if (anchors.some((anchor) => anchor.id === newId))
      return `Another anchor already uses "${newId}".`;

    const retarget = (link: LocationLink) =>
      link.targetMapId === currentMap.id && link.targetAnchorId === id;
    set((state) => {
      if (!state.currentMap) return;
      const anchor = ensureAnchorCollection(state.currentMap).find((item) => item.id === id);
      if (anchor) anchor.id = newId;
      for (const link of state.currentMap.locationLinks ?? [])
        if (retarget(link as LocationLink)) link.targetAnchorId = newId;
      if (state.selectedAnchorId === id) state.selectedAnchorId = newId;
    });
    // Links in other maps that arrive at this anchor.
    for (const otherMap of maps) {
      if (otherMap.id === currentMap.id || !(otherMap.locationLinks ?? []).some(retarget)) continue;
      const updated: GameMap = {
        ...otherMap,
        locationLinks: otherMap.locationLinks!.map((link) =>
          retarget(link) ? { ...link, targetAnchorId: newId } : link,
        ),
      };
      set((state) => {
        upsertMapInState(state, updated);
      });
      saveMapDebounced(updated);
    }
    const latest = get().currentMap;
    if (latest) saveMapDebounced(latest);
    return null;
  },

  selectAnchor: (id) =>
    set((state) => {
      state.selectedAnchorId = id;
      if (id !== null) {
        state.selectedLinkId = null;
        state.selectedEntityId = null;
      }
    }),

  addLocationLink: (link) => {
    set((state) => {
      if (!state.currentMap) return;
      if (
        state.currentMap.spatialPrimitives?.triggers?.some(
          (t) => t.id === link.triggerId && t.type === 'cutscene',
        )
      )
        throw new Error('A cutscene trigger cannot also be a location link.');
      if (!state.currentMap.locationLinks) state.currentMap.locationLinks = [];
      state.currentMap.locationLinks.push(castDraft(link));
      state.selectedLinkId = link.id;
      state.selectedAnchorId = null;
    });
    const { currentMap } = get();
    if (currentMap) saveMapDebounced(currentMap);
  },

  updateLocationLink: (id, updates, skipSave = false) => {
    set((state) => {
      if (!state.currentMap?.locationLinks) return;
      const link = state.currentMap.locationLinks.find((l) => l.id === id);
      if (link) {
        if (
          state.currentMap.spatialPrimitives?.triggers?.some(
            (t) => t.id === (updates.triggerId ?? link.triggerId) && t.type === 'cutscene',
          )
        )
          throw new Error('A cutscene trigger cannot also be a location link.');
        Object.assign(link, updates);
      }
    });
    if (!skipSave) {
      const { currentMap } = get();
      if (currentMap) saveMapDebounced(currentMap);
    }
  },

  removeLocationLink: (id) => {
    set((state) => {
      if (!state.currentMap?.locationLinks) return;
      state.currentMap.locationLinks = state.currentMap.locationLinks.filter((l) => l.id !== id);
      if (state.selectedLinkId === id) state.selectedLinkId = null;
    });
    const { currentMap } = get();
    if (currentMap) saveMapDebounced(currentMap);
  },

  selectLink: (id) =>
    set((state) => {
      state.selectedLinkId = id;
      if (id !== null) {
        state.selectedEntityId = null;
        state.selectedAnchorId = null;
      }
    }),

  addMapAnchor: (mapId, anchor) => {
    const { currentMap, maps } = get();
    const source = currentMap?.id === mapId ? currentMap : maps.find((map) => map.id === mapId);
    if (!source) throw new Error(`Map ${mapId} is not loaded.`);
    if (source.spatialPrimitives?.anchors?.some((existing) => existing.id === anchor.id))
      throw new Error(`Map ${mapId} already has the anchor ${anchor.id}.`);
    let updatedMap: GameMap | null = null;
    set((state) => {
      const targetMap =
        state.currentMap?.id === mapId
          ? state.currentMap
          : state.maps.find((map) => map.id === mapId);
      if (!targetMap) return;
      const anchors = targetMap.spatialPrimitives?.anchors ?? [];
      updatedMap = {
        ...targetMap,
        spatialPrimitives: {
          ...(targetMap.spatialPrimitives ?? {}),
          anchors: [
            ...anchors,
            { ...anchor, facing: normalizeFacing(anchor.facing ?? DEFAULT_LINK_FACING) },
          ],
        },
      };
      upsertMapInState(state, updatedMap);
    });
    if (updatedMap) saveMapDebounced(updatedMap);
  },

  updateMapAnchor: (mapId, anchorId, updates, skipSave = false) => {
    const normalizedUpdates = { ...updates };
    if (normalizedUpdates.facing) {
      normalizedUpdates.facing = normalizeFacing(normalizedUpdates.facing);
    }

    let updatedMap: GameMap | null = null;

    set((state) => {
      const targetMap = state.maps.find((map) => map.id === mapId);
      if (!targetMap) return;

      const anchors = targetMap.spatialPrimitives?.anchors ?? [];
      if (!anchors.some((anchor) => anchor.id === anchorId)) return;

      updatedMap = {
        ...targetMap,
        spatialPrimitives: {
          ...(targetMap.spatialPrimitives ?? {}),
          anchors: anchors.map((anchor) =>
            anchor.id === anchorId ? { ...anchor, ...normalizedUpdates } : anchor,
          ),
        },
      };

      upsertMapInState(state, updatedMap);
    });

    if (!skipSave && updatedMap) {
      saveMapDebounced(updatedMap);
    }
  },

  addRoadPath: (road) => {
    let updatedMap: GameMap | null = null;
    set((state) => {
      const target = state.currentMap;
      if (!target) return;
      if (!target.spatialPrimitives) target.spatialPrimitives = {};
      if (!target.spatialPrimitives.paths) target.spatialPrimitives.paths = [];
      target.spatialPrimitives.paths.push(road);
      state.selectedRoadId = road.id;
      updatedMap = target;
      upsertMapInState(state, target);
    });
    if (updatedMap) saveMapDebounced(updatedMap);
  },

  updateRoadPath: (roadId, updates) => {
    let updatedMap: GameMap | null = null;
    set((state) => {
      const target = state.currentMap;
      const paths = target?.spatialPrimitives?.paths;
      if (!target || !paths) return;
      const road = paths.find((entry) => entry.id === roadId);
      if (!road) return;
      Object.assign(road, updates);
      updatedMap = target;
      upsertMapInState(state, target);
    });
    if (updatedMap) saveMapDebounced(updatedMap);
  },

  removeRoadPath: (roadId) => {
    let updatedMap: GameMap | null = null;
    set((state) => {
      const target = state.currentMap;
      const paths = target?.spatialPrimitives?.paths;
      if (!target || !paths) return;
      target.spatialPrimitives!.paths = paths.filter((entry) => entry.id !== roadId);
      if (state.selectedRoadId === roadId) state.selectedRoadId = null;
      updatedMap = target;
      upsertMapInState(state, target);
    });
    if (updatedMap) saveMapDebounced(updatedMap);
  },
});
