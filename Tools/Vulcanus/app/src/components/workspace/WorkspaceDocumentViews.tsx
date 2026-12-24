import { QuestEditor } from '../screens/quest/QuestEditor';
import { ObjectEditor } from '../screens/object/ObjectEditor';
import { IslandConceptEditor, IslandPlanningEditor } from '../screens/island-planning/IslandPlanningEditor';
import { BiomeEditor } from '../screens/island-planning/BiomeEditor';
import { PlantEditor, PlantElementEditor } from '../screens/vegetation/PlantEditor';
import { KitGlobalEditor } from '../screens/building/KitGlobalEditor';
import { BuildingEditor } from '../screens/building/BuildingEditor';
import { BuildingKitEditor } from '../screens/building/BuildingKitEditor';
import { MaterialEditor } from '../screens/building/MaterialEditor';
import React from 'react';
import { EditorDocumentFrame } from '../common/EditorDocumentFrame';
import { ErrorBoundary } from '../common/ErrorBoundary';
import { documentPresentation, documentTitle } from './documentPresentation';
import {
  getEditorResourceDocumentId,
  getEditorResourceTypeFromDocument,
} from '../../lib/editorResourceTypes';
import { ResourceLinks } from './ResourceLinks';
import { MapToolbar, MapToolbarActions } from '../layout/MapToolbar';
import { TilesetToolbar } from '../screens/tileset/TilesetToolbar';
import { HStack } from '@chakra-ui/react';
import { CutsceneEditor } from '../screens/cutscene/CutsceneEditor';
import { EmptyScreen } from '../screens/common/EmptyScreen';
import {
  CharacterEditor,
  DialogueEditor,
  EntityEditor,
  ItemEditor,
  ShopEditor,
  RoutineEditor,
  MapEditor,
  TilesetEditor,
  ScriptingApiBrowser,
  SettingsEditor,
} from '../screens';
import { ConfigurationEditor } from '../screens/settings/ConfigurationEditor';
import { DataEditor } from '../screens/data/DataEditor';
import { MusicEditor } from '../screens/music/MusicEditor';
import { TerrainEditor } from '../screens/terrain/TerrainEditor';
import { useEditorStore } from '../../store/useEditorStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { WorkspaceTab } from '../../types/workspace';
import { KitPartEditor } from '../screens/building/KitPartEditor';
import { isOutdoorMap } from '../../lib/outdoorMap';

/** Memoized: the open editor re-renders for its own state, not for every App render. */
export const ActiveWorkspaceDocument = React.memo(function ActiveWorkspaceDocument({
  tab,
}: {
  tab: WorkspaceTab | null;
}) {
  if (!tab) {
    return (
      <EmptyScreen
        icon="🗂️"
        title="No Document Open"
        description="Choose a location, tileset, settings page, or configuration screen from the content browser or the Tools menu."
      />
    );
  }

  return <WorkspaceDocumentFrame tab={tab} />;
});

function WorkspaceDocumentFrame({ tab }: { tab: WorkspaceTab }) {
  const title = useEditorStore((state) => documentTitle(tab.document, state));
  const outdoorLocation = useEditorStore(
    (state) => tab.document.kind === 'location' && isOutdoorMap(state.currentMap),
  );
  const presentation = documentPresentation[tab.document.kind];
  const toolbar =
    tab.document.kind === 'location' && !outdoorLocation ? (
      <>
        <MapToolbar />
        <HStack ml="auto">
          <MapToolbarActions />
        </HStack>
      </>
    ) : tab.document.kind === 'tileset' ? (
      <TilesetToolbar />
    ) : undefined;
  const resourceId = getEditorResourceDocumentId(tab.document);
  const resourceType = getEditorResourceTypeFromDocument(tab.document);
  return (
    <EditorDocumentFrame
      {...presentation}
      title={title}
      resourceId={resourceId}
      toolbar={toolbar}
      headerExtras={
        resourceId && resourceType ? (
          <ResourceLinks resource={{ type: resourceType, id: resourceId }} />
        ) : undefined
      }
    >
      <ErrorBoundary key={tab.id} label={title || tab.document.kind}>
        <WorkspaceDocumentContent tab={tab} />
      </ErrorBoundary>
    </EditorDocumentFrame>
  );
}

const WorkspaceDocumentContent: React.FC<{ tab: WorkspaceTab }> = ({ tab }) => {
  switch (tab.document.kind) {
    case 'location':
      return <MapEditor />;
    case 'tileset':
      return <TilesetEditor />;
    case 'settings':
      return <SettingsEditor />;
    case 'configuration':
      return <ConfigurationWorkspaceDocument document={tab.document} />;
    case 'entities':
      return <EntityEditor />;
    case 'characters':
      return <CharacterEditor />;
    case 'items':
      return <ItemEditor />;
    case 'cutscene':
      return <CutsceneEditor cutsceneId={tab.document.cutsceneId} />;
    case 'cutscenes':
      return <CutsceneEditor />;
    case 'dialogues':
      return <DialogueEditor />;
    case 'scripting':
      return <ScriptingApiBrowser />;
    case 'music':
      return <MusicEditor cueId={tab.document.cueId} />;
    case 'terrain':
      return <TerrainEditor key={tab.document.saveUnitId} surfaceId={tab.document.surfaceId} />;
    case 'data':
      return <DataEditor />;
    case 'character':
      return <CharacterResourceDocument characterId={tab.document.characterId} />;
    case 'entity':
      return <EntityResourceDocument entityTypeId={tab.document.entityTypeId} />;
    case 'item':
      return <ItemResourceDocument itemId={tab.document.itemId} />;
    case 'shop':
      return <ShopResourceDocument shopId={tab.document.shopId} />;
    case 'island-planning':
      return <IslandPlanningEditor />;
    case 'kit-global':
      return <KitGlobalEditor />;
    case 'island-element':
      return <IslandConceptEditor key={tab.id} kind={tab.document.kind} id={tab.document.elementId} />;
    case 'island-specification':
      return <IslandConceptEditor key={tab.id} kind={tab.document.kind} id={tab.document.specificationId} />;
    case 'biome':
      return <BiomeEditor key={tab.id} id={tab.document.resourceId} />;
    case 'plant':
      return <PlantEditor key={tab.id} id={tab.document.resourceId} />;
    case 'plant-element':
      return <PlantElementEditor key={tab.id} id={tab.document.resourceId} />;
    case 'quest':
      return <QuestEditor questId={tab.document.questId} />;
    case 'object':
      return <ObjectEditor objectId={tab.document.objectId} />;
    case 'building-kit':
      return <BuildingKitEditor kitId={tab.document.kitId} />;
    case 'kit-part':
      return <KitPartEditor key={tab.id} kitId={tab.document.kitId} part={tab.document.part} />;
    case 'material':
      return <MaterialEditor materialId={tab.document.materialId} />;
    case 'building':
      return <BuildingEditor buildingId={tab.document.buildingId} />;
    case 'routine':
      return <RoutineEditor routineId={tab.document.routineId} />;
    case 'dialogue':
      return <DialogueResourceDocument dialogueId={tab.document.dialogueId} />;
    default: {
      const unhandled: never = tab.document;
      throw new Error(`Unhandled workspace document: ${JSON.stringify(unhandled)}`);
    }
  }
};

const ConfigurationWorkspaceDocument: React.FC<{
  document: Extract<WorkspaceTab['document'], { kind: 'configuration' }>;
}> = ({ document }) => {
  const openDocument = useWorkspaceStore((state) => state.openDocument);

  const handleConfigurationTabChange = React.useCallback(
    (configTab: NonNullable<typeof document.configTab>) => {
      if ((document.configTab ?? 'terrain') === configTab) return;
      openDocument({ ...document, configTab });
    },
    [document, openDocument],
  );

  return (
    <ConfigurationEditor
      initialTab={document.configTab ?? 'terrain'}
      onTabChange={handleConfigurationTabChange}
    />
  );
};

const CharacterResourceDocument: React.FC<{ characterId: string }> = ({ characterId }) => {
  const setSelectedCharacter = useEditorStore((state) => state.setSelectedCharacter);
  React.useEffect(() => {
    setSelectedCharacter(characterId);
  }, [characterId, setSelectedCharacter]);
  return <CharacterEditor />;
};

const EntityResourceDocument: React.FC<{ entityTypeId: string }> = ({ entityTypeId }) => {
  const setSelectedEntityType = useEditorStore((state) => state.setSelectedEntityType);
  React.useEffect(() => {
    setSelectedEntityType(entityTypeId);
  }, [entityTypeId, setSelectedEntityType]);
  return <EntityEditor />;
};

const ShopResourceDocument: React.FC<{ shopId: string }> = ({ shopId }) => {
  const setSelectedShop = useEditorStore((state) => state.setSelectedShop);
  React.useEffect(() => {
    setSelectedShop(shopId);
  }, [shopId, setSelectedShop]);
  return <ShopEditor />;
};

const ItemResourceDocument: React.FC<{ itemId: string }> = ({ itemId }) => {
  const setSelectedItem = useEditorStore((state) => state.setSelectedItem);
  React.useEffect(() => {
    setSelectedItem(itemId);
  }, [itemId, setSelectedItem]);
  return <ItemEditor />;
};

const DialogueResourceDocument: React.FC<{ dialogueId: string }> = ({ dialogueId }) => {
  React.useEffect(() => {
    useEditorStore.setState((state) => {
      state.selectedDialogueId = dialogueId;
      state.selectedDialogueNodeId = null;
    });
  }, [dialogueId]);
  return <DialogueEditor key={dialogueId} />;
};
