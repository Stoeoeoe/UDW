import { resourceFileKey, resourceRegistry } from '../lib/resourceRegistry';
/**
 * Loads all project resources (tilesets, maps, characters, dialogues, etc.) into
 * the store. Extracted from useEditorStore to keep that file focused on wiring.
 */

import { castDraft } from 'immer';
import { useContentBrowserStore } from './useContentBrowserStore';
import type { EditorStore } from './useEditorStore';
import type { StateCreator } from 'zustand';
import { fileSystem } from '../lib/fileSystem';
import { resolveSpriteAsset } from '../lib/asepriteUtils';
import { migrateTilesetOnLoad } from '../lib/tilesetMigration';
import {
  addMissingDefinitionLayers,
  getPreferredSelectedLayerId,
  withHistorySuppressed,
  syncToolStateForSelectedLayer,
} from './storeHelpers';

type SetFn = Parameters<StateCreator<EditorStore, [['zustand/immer', never]], []>>[0];
type GetFn = Parameters<StateCreator<EditorStore, [['zustand/immer', never]], []>>[1];

function setResourceLoadingState(set: SetFn, label: string, progress: number): void {
  set((state) => {
    state.resourceLoadingLabel = label;
    state.resourceLoadingProgress = progress;
  });
}

export async function loadProjectResources(set: SetFn, get: GetFn): Promise<void> {
  set((state) => {
    state.resourceLoadingError = null;
  });
  setResourceLoadingState(set, 'Loading tilesets', 0.12);

  try {
    // Moves of another project, or from before a reload, can't be undone in this one.
    useContentBrowserStore.getState().reset();
    await fileSystem.loadFolders();

    // 1. Load all tilesets
    const tilesets = await fileSystem.loadAllTilesets();
    for (const tileset of tilesets) {
      const migratedTileset = migrateTilesetOnLoad(tileset);
      const tilesObjCount = migratedTileset.tiles ? Object.keys(migratedTileset.tiles).length : 0;
      const normalizedTileCount = Math.max(
        migratedTileset.tileCount || 0,
        tilesObjCount,
        migratedTileset.columns || 1,
      );
      const normalized = {
        ...migratedTileset,
        tileCount: normalizedTileCount,
      } as typeof migratedTileset;
      set((state) => {
        state.tilesets.set(migratedTileset.id, castDraft(normalized));
      });
    }

    set((state) => {
      if (!state.activeTilesetId && tilesets.length > 0) {
        state.activeTilesetId = tilesets[0].id;
        state.selectedTileIndex = 0;
      }
    });

    const proj = get().project;

    setResourceLoadingState(set, 'Loading project definitions', 0.28);

    // 1.5 Terrain types
    if (proj?.terrainTypes?.length) {
      set((state) => {
        state.terrainTypes = proj.terrainTypes!.map((t) => castDraft(t));
      });
    }

    // 1.6 Layer definitions
    set((state) => {
      state.layerDefinitions = castDraft(proj?.layerDefinitions ?? []);
    });

    // 1.7 Entity types
    const entityTypes = await fileSystem.loadAllEntityTypes();
    const effectiveEntityTypes =
      entityTypes.length > 0 ? entityTypes : (proj?.entityTypes?.map((e) => castDraft(e)) ?? []);
    set((state) => {
      state.entityTypes = castDraft(effectiveEntityTypes);
    });

    // 1.72 Tile metadata definitions
    if (proj?.tileMetadataDefinitions?.length) {
      set((state) => {
        state.tileMetadataDefinitions = proj.tileMetadataDefinitions!.map((d) => castDraft(d));
      });
    }

    // 1.73 Location (map) metadata definitions
    if (proj?.locationMetadataDefinitions?.length) {
      set((state) => {
        state.locationMetadataDefinitions = proj.locationMetadataDefinitions!.map((d) =>
          castDraft(d),
        );
      });
    }

    setResourceLoadingState(set, 'Loading resource definitions', 0.48);

    const [
      characters,
      items,
      shops,
      buildingKits,
      materials,
      buildings,
      quests,
      objects,
      routines,
      loadedDialogues,
    ] = await Promise.all([
      fileSystem.loadAllCharacters(),
      fileSystem.loadAllItems(),
      fileSystem.loadAllShops(),
      fileSystem.loadAllBuildingKits(),
      fileSystem.loadAllMaterials(),
      fileSystem.loadAllBuildings(),
      fileSystem.loadAllQuests(),
      fileSystem.loadAllObjects(),
      fileSystem.loadAllRoutines(),
      fileSystem.loadAllDialogues(),
    ]);

    // 1.8 Characters
    set((state) => {
      state.characters = castDraft(characters);
    });

    // 1.81 Item classes (project-level, stored on project)
    set((state) => {
      state.itemClasses = castDraft(proj?.itemClasses ?? []);
    });

    set((state) => {
      state.emotions = castDraft(proj?.emotions ?? []);
      state.tagDefinitions = castDraft(proj?.tags ?? []);
    });

    // 1.82 Items
    set((state) => {
      state.items = castDraft(items);
    });

    // 1.83 Shops
    set((state) => {
      state.shops = castDraft(shops);
      state.savedShops = castDraft(Object.fromEntries(shops.map((shop) => [shop.id, shop])));
      state.shopPast = {};
      state.shopFuture = {};
    });

    set((state) => {
      state.buildingKits = castDraft(buildingKits);
      state.savedBuildingKits = castDraft(
        Object.fromEntries(buildingKits.map((kit) => [kit.id, kit])),
      );
      state.buildingKitPast = {};
      state.buildingKitFuture = {};
      state.materials = castDraft(materials);
      state.savedMaterials = castDraft(Object.fromEntries(materials.map((material) => [material.id, material])));
      state.materialPast = {};
      state.materialFuture = {};
      state.buildings = castDraft(buildings);
      state.savedBuildings = castDraft(
        Object.fromEntries(buildings.map((building) => [building.id, building])),
      );
      state.buildingPast = {};
      state.buildingFuture = {};
    });

    set((state) => {
      state.quests = castDraft(quests);
      state.savedQuests = castDraft(Object.fromEntries(quests.map((quest) => [quest.id, quest])));
      state.questPast = {};
      state.questFuture = {};
    });

    const [islandElements, islandSpecifications, plantElements, plants, biomes] = await Promise.all([
      fileSystem.loadIslandPlanningResources('island-element'),
      fileSystem.loadIslandPlanningResources('island-specification'),
      fileSystem.loadPlantResources('plant-element'),
      fileSystem.loadPlantResources('plant'),
      fileSystem.loadBiomes(),
    ]);
    set({ islandElements, islandSpecifications, plantElements, plants, biomes });

    set((state) => {
      state.objects = castDraft(objects);
      state.savedObjects = castDraft(Object.fromEntries(objects.map((o) => [o.id, o])));
      state.objectPast = {};
      state.objectFuture = {};
    });

    // 1.84 NPC routines
    set((state) => {
      state.routines = castDraft(routines);
      state.savedRoutines = castDraft(
        Object.fromEntries(routines.map((routine) => [routine.id, routine])),
      );
      state.routinePast = {};
      state.routineFuture = {};
    });

    // 1.85 Dialogue documents
    set((state) => {
      state.dialogues = new globalThis.Map(loadedDialogues.map((d) => [d.id, castDraft(d)]));
      state.selectedDialogueId = loadedDialogues[0]?.id ?? null;
      const first = loadedDialogues[0] as unknown as { startNodeId?: string; entryStepId?: string };
      state.selectedDialogueNodeId = first?.startNodeId ?? first?.entryStepId ?? null;
    });

    setResourceLoadingState(set, 'Loading sprites', 0.78);

    const sprites = new Map<string, () => Promise<Blob>>();
    for (const { spriteSheet } of tilesets) {
      if (spriteSheet) sprites.set(spriteSheet, () => fileSystem.loadAsset(spriteSheet));
    }
    for (const entity of effectiveEntityTypes) {
      const path = entity.sprite?.path;
      if (!path || sprites.has(path)) continue;
      sprites.set(path, () => /^([A-Za-z]:[/\\]|\/)/.test(path)
        ? fileSystem.readFileAsBlob(path)
        : fileSystem.loadAsset(path));
    }
    const pending = sprites.entries();
    async function loadSprites() {
      for (const [path, readBlob] of pending) {
        if (get().loadedSprites.has(path)) continue;
        try {
          await get().loadSprite(path, await readBlob());
        } catch (error) {
          console.warn(`Failed to load sprite ${path}:`, error);
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, sprites.size) }, loadSprites));

    setResourceLoadingState(set, 'Loading locations', 0.9);

    // 2. Load all maps
    const maps = await fileSystem.loadAllMaps();
    const layerDefs = get().layerDefinitions;
    const enrichedMaps = maps.map((m) => addMissingDefinitionLayers(m, layerDefs));

    withHistorySuppressed(() =>
      set((state) => {
        state.maps = castDraft(enrichedMaps);
      }),
    );

    try {
      await get().loadCutscenes();
    } catch (error) {
      console.error('Cutscene sources need correction:', error);
    }

    setResourceLoadingState(set, 'Preparing workspace', 0.97);

    if (enrichedMaps.length > 0) {
      withHistorySuppressed(
        () =>
          set((state) => {
            state.currentMap = castDraft(enrichedMaps[0]);
            state.currentMapPath = fileSystem.resolvePath(resourceRegistry.location.folder, resourceFileKey('location', enrichedMaps[0].id));
            state.selectedLayerId = getPreferredSelectedLayerId(enrichedMaps[0]);
            syncToolStateForSelectedLayer(state, { forceDefault: true });
          }),
        { clearHistory: true },
      );
    }

    set((state) => {
      state.resourcesLoaded = true;
      state.resourceLoadingLabel = null;
      state.resourceLoadingProgress = 1;
      state.resourceLoadingError = null;
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    set((state) => {
      state.resourceLoadingLabel = 'Loading failed';
      state.resourceLoadingProgress = 0;
      state.resourceLoadingError = message;
    });
    throw error;
  }
}

/** Loads a single image asset, resolves Aseprite if needed, and registers it. */
export async function loadSprite(path: string, blob: Blob, set: SetFn): Promise<string> {
  const resolved = await resolveSpriteAsset(path, blob);
  const url = URL.createObjectURL(resolved.imageBlob);
  const img = new Image();
  img.src = url;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = reject;
  });
  set((state) => {
    state.loadedSprites = new Map(state.loadedSprites);
    state.loadedSprites.set(path, castDraft(img));
  });
  return url;
}
