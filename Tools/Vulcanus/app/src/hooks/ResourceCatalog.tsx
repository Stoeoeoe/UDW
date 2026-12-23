import React from 'react';
import { useEditorStore } from '../store/useEditorStore';
import { useMapList } from './useMapList';
import { useTerrainStore } from '../store/useTerrainStore';
import { buildCommandPaletteResources } from '../lib/workspaceCommandPalette';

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

  const resources = React.useMemo(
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
    ],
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
