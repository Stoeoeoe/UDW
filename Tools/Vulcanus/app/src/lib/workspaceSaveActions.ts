import { resourceFileKey, resourceRegistry } from './resourceRegistry';
import {
  cancelPendingSaveUnit,
  clearSaveUnit,
  saveMapImmediate,
  saveProjectImmediate,
  saveTilesetImmediate,
  getDirtySaveUnitIds,
  getSaveUnitStatus,
} from './saveManager';
import { fileSystem } from './fileSystem';
import { useEditorStore } from '../store/useEditorStore';
import { useAppSettingsStore } from '../store/useAppSettingsStore';
import { WorkspaceTab } from '../types/workspace';
import { addMissingDefinitionLayers, ensureNavigationLayer } from '../store/storeHelpers';
import { deserializeMap, type WireMap } from './mapMigration';
import { migrateMapToEncodedData } from './tileRef';
import { Map as GameMap, Project, Tileset } from '../types/schema';
import { registerWorkspaceTabSaveOverride, workspaceSaveOverrides } from './workspaceSaveOverrides';

export { registerWorkspaceTabSaveOverride };

export function canSaveWorkspaceTab(tab: WorkspaceTab | null): boolean {
  if (!tab) return false;

  if (workspaceSaveOverrides.has(tab.document.kind)) {
    return true;
  }

  return (
    tab.document.kind === 'location' ||
    tab.document.kind === 'tileset' ||
    tab.document.kind === 'configuration' ||
    tab.document.kind === 'settings' ||
    tab.document.kind === 'entities' ||
    tab.document.kind === 'scripting' ||
    tab.document.kind === 'data' ||
    tab.document.kind === 'cutscene' ||
    tab.document.kind === 'cutscenes' ||
    tab.document.kind === 'character' ||
    tab.document.kind === 'item' ||
    tab.document.kind === 'dialogue' ||
    tab.document.kind === 'shop' ||
    tab.document.kind === 'routine' ||
    tab.document.kind === 'quest' ||
    tab.document.kind === 'object' ||
    tab.document.kind === 'island-element' ||
    tab.document.kind === 'plant' ||
    tab.document.kind === 'plant-element' ||
    tab.document.kind === 'biome' ||
    tab.document.kind === 'island-specification' ||
    tab.document.kind === 'building-kit' ||
    tab.document.kind === 'kit-part' ||
    tab.document.kind === 'material' ||
    tab.document.kind === 'building' ||
    tab.document.kind === 'dialogues'
  );
}

export async function saveWorkspaceTab(tab: WorkspaceTab | null): Promise<void> {
  if (!tab) return;

  const override = workspaceSaveOverrides.get(tab.document.kind);
  if (override?.saveTab) {
    await override.saveTab(tab);
    return;
  }

  const editor = useEditorStore.getState();
  const document = tab.document;
  if (document.kind === 'plant' || document.kind === 'plant-element' || document.kind === 'biome') {
    await editor.saveIslandConcept(document.kind, document.resourceId);
    return;
  }
  if (document.kind === 'island-element') {
    await editor.saveIslandConcept(document.kind, document.elementId);
    return;
  }
  if (document.kind === 'island-specification') {
    await editor.saveIslandConcept(document.kind, document.specificationId);
    return;
  }
  if (document.kind === 'cutscene') {
    await editor.saveCutscene(document.cutsceneId);
    return;
  }
  if (document.kind === 'cutscenes' && editor.selectedCutsceneId) {
    await editor.saveCutscene(editor.selectedCutsceneId);
    return;
  }
  if (document.kind === 'shop') {
    await editor.saveShop(document.shopId);
    // A shop that cannot be written yet is reported, not shown as saved.
    const unit = getSaveUnitStatus(document.saveUnitId);
    if (unit.status === 'error') throw new Error(unit.error ?? 'The shop could not be saved.');
    return;
  }
  if (document.kind === 'object') {
    await editor.saveObject(document.objectId);
    const unit = getSaveUnitStatus(document.saveUnitId);
    if (unit.status === 'error') throw new Error(unit.error ?? 'The object could not be saved.');
    return;
  }
  if (document.kind === 'quest') {
    await editor.saveQuest(document.questId);
    const unit = getSaveUnitStatus(document.saveUnitId);
    if (unit.status === 'error') throw new Error(unit.error ?? 'The quest could not be saved.');
    return;
  }
  if (document.kind === 'material') {
    await editor.saveMaterial(document.materialId);
    const unit = getSaveUnitStatus(document.saveUnitId);
    if (unit.status === 'error') throw new Error(unit.error ?? 'The material could not be saved.');
    return;
  }
  if (document.kind === 'building-kit' || document.kind === 'kit-part') {
    await editor.saveBuildingKit(document.kitId);
    const unit = getSaveUnitStatus(document.saveUnitId);
    if (unit.status === 'error') throw new Error(unit.error ?? 'The kit could not be saved.');
    return;
  }
  if (document.kind === 'building') {
    await editor.saveBuilding(document.buildingId);
    const unit = getSaveUnitStatus(document.saveUnitId);
    if (unit.status === 'error') throw new Error(unit.error ?? 'The building could not be saved.');
    return;
  }
  if (document.kind === 'routine') {
    await editor.saveRoutine(document.routineId);
    const unit = getSaveUnitStatus(document.saveUnitId);
    if (unit.status === 'error') throw new Error(unit.error ?? 'The routine could not be saved.');
    return;
  }

  if (document.kind === 'location') {
    const map =
      editor.currentMap?.id === document.mapId
        ? editor.currentMap
        : (editor.maps.find((entry) => entry.id === document.mapId) ?? null);
    if (map) {
      await saveMapImmediate(map);
      const unit = getSaveUnitStatus(document.saveUnitId);
      if (unit.status === 'error') throw new Error(unit.error ?? 'The map could not be saved.');
    }
    return;
  }

  if (document.kind === 'tileset') {
    const tileset = editor.tilesets.get(document.tilesetId);
    if (tileset) {
      await saveTilesetImmediate(tileset);
    }
    return;
  }

  if (document.kind === 'configuration') {
    if (editor.project) {
      await saveProjectImmediate(editor.project, 'configuration');
    }
    return;
  }

  if (document.kind === 'settings') {
    useAppSettingsStore.getState().saveDraft();
    return;
  }

  if (
    (document.kind === 'entities' || document.kind === 'scripting' || document.kind === 'data') &&
    editor.project
  ) {
    await saveProjectImmediate(editor.project, 'configuration');
  }
}

export async function saveAllDirtyWorkspaceUnits(): Promise<void> {
  const editor = useEditorStore.getState();
  const dirtySaveUnits = getDirtySaveUnitIds();

  for (const saveUnitId of dirtySaveUnits) {
    const separator = saveUnitId.indexOf(':');
    const kind = saveUnitId.slice(0, separator);
    if (kind === 'plant' || kind === 'plant-element') {
      await editor.saveIslandConcept(kind, saveUnitId.slice(separator + 1));
      continue;
    }
    if (saveUnitId.startsWith('biome:')) {
      await editor.saveIslandConcept('biome', saveUnitId.slice('biome:'.length));
      continue;
    }
    if (saveUnitId.startsWith('island-element:')) {
      await editor.saveIslandConcept('island-element', saveUnitId.slice('island-element:'.length));
      continue;
    }
    if (saveUnitId.startsWith('island-specification:')) {
      await editor.saveIslandConcept('island-specification', saveUnitId.slice('island-specification:'.length));
      continue;
    }
    if (saveUnitId.startsWith('cutscene:')) {
      await editor.saveCutscene(saveUnitId.slice('cutscene:'.length));
      continue;
    }
    if (saveUnitId.startsWith('shop:')) {
      await editor.saveShop(saveUnitId.slice('shop:'.length));
      continue;
    }
    if (saveUnitId.startsWith('object:')) {
      await editor.saveObject(saveUnitId.slice('object:'.length));
      continue;
    }
    if (saveUnitId.startsWith('quest:')) {
      await editor.saveQuest(saveUnitId.slice('quest:'.length));
      continue;
    }
    if (saveUnitId.startsWith('material:')) {
      await editor.saveMaterial(saveUnitId.slice('material:'.length));
      continue;
    }
    if (saveUnitId.startsWith('building-kit:')) {
      await editor.saveBuildingKit(saveUnitId.slice('building-kit:'.length));
      continue;
    }
    if (saveUnitId.startsWith('building:')) {
      await editor.saveBuilding(saveUnitId.slice('building:'.length));
      continue;
    }
    if (saveUnitId.startsWith('routine:')) {
      await editor.saveRoutine(saveUnitId.slice('routine:'.length));
      continue;
    }
    if (saveUnitId.startsWith('location:')) {
      const mapId = saveUnitId.slice('location:'.length);
      const map =
        editor.currentMap?.id === mapId
          ? editor.currentMap
          : (editor.maps.find((entry) => entry.id === mapId) ?? null);
      if (map) {
        await saveMapImmediate(map);
      }
      continue;
    }

    if (saveUnitId.startsWith('tileset:')) {
      const tilesetId = saveUnitId.slice('tileset:'.length);
      const tileset = editor.tilesets.get(tilesetId);
      if (tileset) {
        await saveTilesetImmediate(tileset);
      }
      continue;
    }

    if (saveUnitId === 'configuration') {
      if (editor.project) {
        await saveProjectImmediate(editor.project, 'configuration');
      }
      continue;
    }

    if (saveUnitId === 'settings') {
      useAppSettingsStore.getState().saveDraft();
    }
  }

  for (const override of workspaceSaveOverrides.values()) {
    if (override.saveAll) {
      await override.saveAll();
    }
  }
}

function applyDiscardedProject(nextProject: Project): void {
  const editor = useEditorStore.getState();
  const nextMaps = editor.maps.map((map) =>
    ensureNavigationLayer(addMissingDefinitionLayers(map, nextProject.layerDefinitions ?? [])),
  );
  const nextCurrentMap = editor.currentMap
    ? (nextMaps.find((map) => map.id === editor.currentMap?.id) ?? null)
    : null;

  useEditorStore.setState({
    project: nextProject,
    terrainTypes: nextProject.terrainTypes ?? [],
    layerDefinitions: nextProject.layerDefinitions ?? [],
    tileMetadataDefinitions: nextProject.tileMetadataDefinitions ?? [],
    locationMetadataDefinitions: nextProject.locationMetadataDefinitions ?? [],
    itemClasses: nextProject.itemClasses ?? [],
    emotions: nextProject.emotions ?? [],
    tagDefinitions: nextProject.tags ?? [],
    maps: nextMaps,
    currentMap: nextCurrentMap,
  });

  if (nextCurrentMap) {
    useEditorStore.getState().setCurrentMap(nextCurrentMap);
  }
}

function normalizeTileset(rawTileset: Tileset): Tileset {
  const tilesObjCount = rawTileset.tiles ? Object.keys(rawTileset.tiles).length : 0;
  return {
    ...rawTileset,
    tileCount: Math.max(rawTileset.tileCount || 0, tilesObjCount, rawTileset.columns || 1),
  };
}

export async function discardWorkspaceTabChanges(tab: WorkspaceTab | null): Promise<void> {
  if (!tab) return;

  const override = workspaceSaveOverrides.get(tab.document.kind);
  if (override?.discardTab) {
    await override.discardTab(tab);
    return;
  }

  const { document } = tab;
  if (document.kind === 'island-element') {
    useEditorStore.getState().discardIslandConcept(document.kind, document.elementId);
    return;
  }
  if (document.kind === 'plant' || document.kind === 'plant-element' || document.kind === 'biome') {
    useEditorStore.getState().discardIslandConcept(document.kind, document.resourceId);
    return;
  }
  if (document.kind === 'island-specification') {
    useEditorStore.getState().discardIslandConcept(document.kind, document.specificationId);
    return;
  }
  if (document.kind === 'cutscene') {
    useEditorStore.getState().discardCutscene(document.cutsceneId);
    return;
  }
  if (document.kind === 'cutscenes') {
    const editor = useEditorStore.getState();
    if (editor.selectedCutsceneId) editor.discardCutscene(editor.selectedCutsceneId);
    return;
  }
  if (document.kind === 'shop') {
    useEditorStore.getState().discardShop(document.shopId);
    return;
  }
  if (document.kind === 'object') {
    useEditorStore.getState().discardObject(document.objectId);
    return;
  }
  if (document.kind === 'quest') {
    useEditorStore.getState().discardQuest(document.questId);
    return;
  }
  if (document.kind === 'material') {
    useEditorStore.getState().discardMaterial(document.materialId);
    return;
  }
  if (document.kind === 'building-kit' || document.kind === 'kit-part') {
    useEditorStore.getState().discardBuildingKit(document.kitId);
    return;
  }
  if (document.kind === 'building') {
    useEditorStore.getState().discardBuilding(document.buildingId);
    return;
  }
  if (document.kind === 'routine') {
    useEditorStore.getState().discardRoutine(document.routineId);
    return;
  }
  cancelPendingSaveUnit(document.saveUnitId);

  if (document.kind === 'settings') {
    useAppSettingsStore.getState().resetDraft();
    clearSaveUnit(document.saveUnitId);
    return;
  }

  if (
    document.kind === 'configuration' ||
    document.kind === 'entities' ||
    document.kind === 'scripting' ||
    document.kind === 'data'
  ) {
    const editor = useEditorStore.getState();
    if (!editor.project) return;
    const rawProject = await fileSystem.readJson(
      resourceRegistry.project.folder,
      resourceFileKey('project', editor.project.id),
    );
    if (!rawProject) return;
    applyDiscardedProject(rawProject as Project);
    clearSaveUnit(document.saveUnitId);
    return;
  }

  if (document.kind === 'entity') {
    const rawEntityType = await fileSystem.readJson(
      resourceRegistry.entity.folder,
      resourceFileKey('entity', document.entityTypeId),
    );
    if (!rawEntityType) return;

    useEditorStore.setState((state) => ({
      entityTypes: state.entityTypes.map((entityType) =>
        entityType.id === document.entityTypeId ? (rawEntityType as typeof entityType) : entityType,
      ),
    }));

    clearSaveUnit(document.saveUnitId);
    return;
  }

  if (document.kind === 'location') {
    const rawMap = await fileSystem.readJson(
      resourceRegistry.location.folder,
      resourceFileKey('location', document.mapId),
    );
    if (!rawMap) return;

    const editor = useEditorStore.getState();
    const nextMap = ensureNavigationLayer(
      addMissingDefinitionLayers(
        deserializeMap(migrateMapToEncodedData(rawMap as GameMap) as unknown as WireMap),
        editor.layerDefinitions,
      ),
    );

    useEditorStore.setState((state) => ({
      maps: state.maps.map((map) => (map.id === nextMap.id ? nextMap : map)),
      currentMap: state.currentMap?.id === nextMap.id ? nextMap : state.currentMap,
    }));

    if (editor.currentMap?.id === nextMap.id) {
      editor.setCurrentMap(nextMap);
    }

    clearSaveUnit(document.saveUnitId);
    return;
  }

  if (document.kind === 'tileset') {
    const rawTileset = await fileSystem.readJson(
      resourceRegistry.tileset.folder,
      resourceFileKey('tileset', document.tilesetId),
    );
    if (!rawTileset) return;

    const nextTileset = normalizeTileset(rawTileset as Tileset);
    useEditorStore.setState((state) => {
      const nextTilesets = new Map(state.tilesets);
      nextTilesets.set(nextTileset.id, nextTileset);
      return {
        tilesets: nextTilesets,
      };
    });

    clearSaveUnit(document.saveUnitId);
  }
}
