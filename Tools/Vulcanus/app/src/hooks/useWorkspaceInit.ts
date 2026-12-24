import React from 'react';
import { useEditorStore } from '../store/useEditorStore';
import { useMapList } from './useMapList';
import { useMusicStore } from '../store/useMusicStore';
import { useTerrainStore } from '../store/useTerrainStore';
import { getDocumentSaveUnitId, useWorkspaceStore } from '../store/useWorkspaceStore';
import { createEditorResourceDocument } from '../lib/editorResourceTypes';
import { documentFromHash, documentToHash } from '../lib/workspaceRouting';
import {
  applyTabSession,
  captureTabSession,
  ensureDocumentSession,
} from '../lib/workspaceController';
import { WorkspaceTab } from '../types/workspace';
import { useSaveStore } from '../lib/saveManager';
import {
  persistWorkspaceSession,
  restoreWorkspaceSession,
  persistWorkspaceNavigation,
  restoreWorkspaceNavigation,
} from '../lib/workspacePersistence';

export function useWorkspaceInit() {
  const project = useEditorStore((state) => state.project);
  const projectPath = useEditorStore((state) => state.projectPath);
  const resourcesLoaded = useEditorStore((state) => state.resourcesLoaded);
  const maps = useMapList();
  const tilesets = useEditorStore((state) => state.tilesets);
  const entityTypes = useEditorStore((state) => state.entityTypes);
  const characters = useEditorStore((state) => state.characters);
  const items = useEditorStore((state) => state.items);
  const shops = useEditorStore((state) => state.shops);
  const quests = useEditorStore((state) => state.quests);
  const objects = useEditorStore((state) => state.objects);
  const islandElements = useEditorStore((state) => state.islandElements);
  const plants = useEditorStore((state) => state.plants);
  const plantElements = useEditorStore((state) => state.plantElements);
  const islandSpecifications = useEditorStore((state) => state.islandSpecifications);
  const biomes = useEditorStore((state) => state.biomes);
  const buildingKits = useEditorStore((state) => state.buildingKits);
  const materials = useEditorStore((state) => state.materials);
  const buildings = useEditorStore((state) => state.buildings);
  const routines = useEditorStore((state) => state.routines);
  const dialogues = useEditorStore((state) => state.dialogues);
  const cutscenes = useEditorStore((s) => s.cutscenes);
  const cutsceneLabels = useEditorStore((s) => s.cutsceneLabels);
  const musicCues = useMusicStore((s) => s.cues);

  const tabs = useWorkspaceStore((state) => state.tabs);
  const activeTabId = useWorkspaceStore((state) => state.activeTabId);
  const favoriteResourceKeys = useWorkspaceStore((state) => state.favoriteResourceKeys);
  const recentResourceKeys = useWorkspaceStore((state) => state.recentResourceKeys);
  const openDocument = useWorkspaceStore((state) => state.openDocument);
  const activateTab = useWorkspaceStore((state) => state.activateTab);
  const restoreWorkspace = useWorkspaceStore((state) => state.restoreWorkspace);
  const restoreNavigation = useWorkspaceStore((state) => state.restoreNavigation);
  const resetWorkspace = useWorkspaceStore((state) => state.resetWorkspace);

  const initializedProjectPathRef = React.useRef<string | null>(null);
  const previousTabRef = React.useRef<WorkspaceTab | null>(null);

  const activeTab = React.useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? null,
    [activeTabId, tabs],
  );

  React.useEffect(() => {
    if (!projectPath) {
      useMusicStore.getState().clear();
      return;
    }
    if (!resourcesLoaded) return;
    void useMusicStore
      .getState()
      .refresh(projectPath)
      .catch((error) => console.error('Could not list music cues:', error));
  }, [projectPath, resourcesLoaded]);

  React.useEffect(() => {
    if (resourcesLoaded && projectPath) void useTerrainStore.getState().load();
  }, [projectPath, resourcesLoaded]);

  React.useEffect(() => {
    if (!resourcesLoaded) {
      initializedProjectPathRef.current = null;
    }
  }, [resourcesLoaded]);

  React.useEffect(() => {
    if (!project || !projectPath) {
      resetWorkspace();
      useSaveStore.getState().setActiveSaveUnit(null);
      previousTabRef.current = null;
      initializedProjectPathRef.current = null;
    }
  }, [project, projectPath, resetWorkspace]);

  React.useEffect(() => {
    if (!project || !projectPath || !resourcesLoaded) return;
    if (initializedProjectPathRef.current === projectPath) return;

    const snapshot = {
      maps,
      tilesets,
      characters,
      entityTypes,
      items,
      shops,
      quests,
      objects,
      islandElements,
      plants,
      plantElements,
      islandSpecifications,
      biomes,
      buildingKits,
      materials,
      buildings,
      routines,
      dialogues: Array.from(dialogues.values()),
      cutscenes,
      cutsceneLabels,
      musicCues,
    };
    const restored = restoreWorkspaceSession(projectPath, snapshot);
    restoreNavigation(restoreWorkspaceNavigation(projectPath));

    if (restored) {
      restoreWorkspace(restored);
      restored.tabs.forEach((tab) => ensureDocumentSession(tab.document, tab.id));
    }

    const routeDocument = documentFromHash(window.location.hash, snapshot);
    if (routeDocument) {
      const tab = openDocument(routeDocument);
      ensureDocumentSession(tab.document, tab.id);
      activateTab(tab.id);
    } else if (!restored?.tabs.length) {
      const [map] = maps;
      if (map) {
        const tab = openDocument(createEditorResourceDocument({ type: 'location', id: map.id, name: map.name }));
        ensureDocumentSession(tab.document, tab.id);
        activateTab(tab.id);
      }
    }

    initializedProjectPathRef.current = projectPath;
  }, [
    project,
    projectPath,
    resourcesLoaded,
    maps,
    tilesets,
    characters,
    entityTypes,
    items,
    shops,
    quests,
    objects,
    islandElements,
    plants,
    plantElements,
    islandSpecifications,
    buildingKits,
    materials,
    buildings,
    routines,
    dialogues,
    cutscenes,
    cutsceneLabels,
    musicCues,
    openDocument,
    activateTab,
    restoreWorkspace,
    restoreNavigation,
  ]);

  React.useEffect(() => {
    if (!project || !projectPath || !resourcesLoaded) return;

    const syncFromHash = () => {
      const document = documentFromHash(window.location.hash, {
        maps,
        tilesets,
        characters,
        entityTypes,
        items,
        shops,
        quests,
        objects,
        islandElements,
        plants,
        plantElements,
        islandSpecifications,
      biomes,
        buildingKits,
        materials,
        buildings,
        routines,
        dialogues: Array.from(dialogues.values()),
        cutscenes,
        cutsceneLabels,
        musicCues,
      });
      if (!document) return;
      const tab = openDocument(document);
      ensureDocumentSession(tab.document, tab.id);
      activateTab(tab.id);
    };

    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, [
    project,
    projectPath,
    resourcesLoaded,
    maps,
    tilesets,
    characters,
    entityTypes,
    items,
    shops,
    quests,
    objects,
    islandElements,
    plants,
    plantElements,
    islandSpecifications,
    buildingKits,
    materials,
    buildings,
    routines,
    dialogues,
    cutscenes,
    cutsceneLabels,
    musicCues,
    openDocument,
    activateTab,
  ]);

  React.useEffect(() => {
    if (!projectPath || !resourcesLoaded) return;
    persistWorkspaceSession(projectPath, { tabs, activeTabId });
  }, [projectPath, resourcesLoaded, tabs, activeTabId]);

  React.useEffect(() => {
    if (!projectPath || !resourcesLoaded || initializedProjectPathRef.current !== projectPath)
      return;
    // Initialization above may have restored preferences during this same effect flush.
    const current = useWorkspaceStore.getState();
    persistWorkspaceNavigation(projectPath, {
      favoriteResourceKeys: current.favoriteResourceKeys,
      recentResourceKeys: current.recentResourceKeys,
    });
  }, [projectPath, resourcesLoaded, favoriteResourceKeys, recentResourceKeys]);

  React.useEffect(() => {
    if (!project) return;

    const previousTab = previousTabRef.current;
    if (previousTab && previousTab.id !== activeTab?.id) {
      captureTabSession(previousTab);
    }

    if (activeTab) {
      applyTabSession(activeTab);
      useSaveStore.getState().setActiveSaveUnit(getDocumentSaveUnitId(activeTab.document));
      const nextHash = documentToHash(activeTab.document);
      if (window.location.hash !== nextHash) {
        window.history.replaceState(null, '', nextHash);
      }
    } else {
      useSaveStore.getState().setActiveSaveUnit(null);
    }

    previousTabRef.current = activeTab;
  }, [activeTab, project]);

}

export function useBeforeUnloadGuard() {
  const dirtySaveUnitCount = useSaveStore(
    (state) => Object.values(state.saveUnits).filter((unit) => unit.dirty).length,
  );

  React.useEffect(() => {
    if (!dirtySaveUnitCount) return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [dirtySaveUnitCount]);
}
