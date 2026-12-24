import React from 'react';
import { useEditorStore } from '../store/useEditorStore';
import { useMapList } from './useMapList';
import { useMusicStore } from '../store/useMusicStore';
import { useTerrainStore } from '../store/useTerrainStore';
import { useResourceInfoStore } from '../store/useResourceInfoStore';
import { folderOf, tagsOf } from '../lib/projectContent';
import { buildCommandPaletteResources, type CommandPaletteResource } from '../lib/workspaceCommandPalette';

/** A resource with its place in the project and its tags. */
export interface ProjectResource extends CommandPaletteResource {
  id: string;
  folder: string;
  tags: string[];
}

function useProjectCatalog() {
  const maps = useMapList();
  const tilesets = useEditorStore((state) => state.tilesets);
  const terrainSurfaces = useTerrainStore((state) => state.surfaces);
  const terrainRockTypes = useTerrainStore((state) => state.rockTypes);
  const entityTypes = useEditorStore((state) => state.entityTypes);
  const characters = useEditorStore((state) => state.characters);
  const items = useEditorStore((state) => state.items);
  const shops = useEditorStore((state) => state.shops);
  const quests = useEditorStore((state) => state.quests);
  const objects = useEditorStore((state) => state.objects);
  const buildingKits = useEditorStore((state) => state.buildingKits);
  const materials = useEditorStore((state) => state.materials);
  const buildings = useEditorStore((state) => state.buildings);
  const routines = useEditorStore((state) => state.routines);
  const dialogues = useEditorStore((state) => state.dialogues);
  const cutscenes = useEditorStore((s) => s.cutscenes);
  const cutsceneLabels = useEditorStore((s) => s.cutsceneLabels);
  const musicCues = useMusicStore((state) => state.cues);
  const plants = useEditorStore((state) => state.plants);
  const plantElements = useEditorStore((state) => state.plantElements);
  const biomes = useEditorStore((state) => state.biomes);
  const islandElements = useEditorStore((state) => state.islandElements);
  const islandSpecifications = useEditorStore((state) => state.islandSpecifications);

  const listed = React.useMemo(
    () =>
      buildCommandPaletteResources({
        maps,
        tilesets,
        terrainSurfaces,
        terrainRockTypes,
        entityTypes,
        characters,
        items,
        shops,
        quests,
        objects,
        buildingKits,
        materials,
        buildings,
        routines,
        dialogues: Array.from(dialogues.values()),
        cutscenes,
        cutsceneLabels,
        musicCues,
        plants,
        plantElements,
        biomes,
        islandElements,
        islandSpecifications,
      }),
    [
      characters,
      dialogues,
      cutscenes,
      cutsceneLabels,
      entityTypes,
      items,
      maps,
      shops,
      quests,
      objects,
      buildingKits,
      materials,
      buildings,
      routines,
      tilesets,
      terrainSurfaces,
      terrainRockTypes,
      musicCues,
      plants,
      plantElements,
      biomes,
      islandElements,
      islandSpecifications,
    ],
  );

  const folders = useResourceInfoStore((state) => state.folders);
  const tags = useResourceInfoStore((state) => state.tags);
  const islandConceptDrafts = useEditorStore((state) => state.islandConceptDrafts);
  const resources = React.useMemo(
    () => listed.map((resource): ProjectResource => {
      const folder = folderOf(resource.key);
      return { ...resource, id: resource.key.slice(resource.type.length + 1), folder, tags: tagsOf(resource.key),
        secondaryLabel: resource.secondaryLabel ?? (folder || undefined) };
    }),
    // The folders and tags are read from the stores these come from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [listed, folders, tags, islandConceptDrafts],
  );

  const resourceMap = React.useMemo(
    () => new Map(resources.map((resource) => [resource.key, resource])),
    [resources],
  );

  return React.useMemo(() => ({ resources, resourceMap }), [resources, resourceMap]);
}

const Catalog = React.createContext<ReturnType<typeof useProjectCatalog> | null>(null);

export function ResourceCatalogProvider({ children }: React.PropsWithChildren) {
  const catalog = useProjectCatalog();
  return <Catalog.Provider value={catalog}>{children}</Catalog.Provider>;
}

export function useResourceCatalog() {
  const catalog = React.useContext(Catalog);
  if (!catalog) throw new Error('A resource catalog provider is required.');
  return catalog;
}
