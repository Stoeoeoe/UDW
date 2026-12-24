import React, { useCallback } from 'react';
import { FormControl, FormErrorMessage, FormHelperText, Input, Select } from '@chakra-ui/react';
import { CreateItemDialog } from '../common/CreateItemDialog';
import { FormLabel } from '../common/FormLabel';
import { createEditorResourceDocument, getEditorResourceTypeLabel } from '../../lib/editorResourceTypes';
import { fileSystem } from '../../lib/fileSystem';
import { useEditorStore } from '../../store/useEditorStore';
import { useResolvedKitsStore } from '../../store/useResolvedKitsStore';
import { qualifyResourceId } from '../../lib/resourceIds';
import { newBuilding } from '../../lib/buildings/newBuilding';
import { generateBuildingVariant } from '../../lib/buildings/buildingVariant';
import { kitWithAppearance } from '../../lib/buildings/architectureKit';
import { newPlant } from '../../lib/plants';
import type { WorkspaceDocument } from '../../types/workspace';

export const CreateNewResourceDialog: React.FC<{
  kind:
    | 'character'
    | 'entity'
    | 'item'
    | 'shop'
    | 'cutscene'
    | 'object'
    | 'island-element'
    | 'plant'
    | 'plant-element'
    | 'building-kit'
    | 'material'
    | 'biome'
    | 'building';
  folderPath: string;
  onClose: () => void;
  onOpenDocument: (document: WorkspaceDocument, options?: { pin?: boolean }) => void;
}> = ({ kind, folderPath, onClose, onOpenDocument }) => {
  const store = useEditorStore.getState();
  const [archetypeId, setArchetypeId] = React.useState('');
  const [seed, setSeed] = React.useState('0');
  const [generationError, setGenerationError] = React.useState('');
  const archetypes = kind === 'building' ? Object.values(store.savedBuildings) : [];

  const existingIds = React.useMemo(() => {
    switch (kind) {
      case 'cutscene':
        return useEditorStore.getState().cutscenes.map((scene) => scene.id);
      case 'character':
        return useEditorStore.getState().characters.map((character) => character.id);
      case 'entity':
        return useEditorStore.getState().entityTypes.map((entityType) => entityType.id);
      case 'item':
        return useEditorStore.getState().items.map((item) => item.id);
      case 'shop':
        return useEditorStore.getState().shops.map((shop) => shop.id);
      case 'object':
        return useEditorStore.getState().objects.map((object) => object.id);
      case 'island-element':
        return useEditorStore.getState().islandElements.map(({ id }) => id);
      case 'plant':
        return store.plants.map(({ id }) => id);
      case 'plant-element':
        return store.plantElements.map(({ id }) => id);
      case 'biome':
        return store.biomes.map(({ id }) => id);
      case 'building-kit':
        return useEditorStore.getState().buildingKits.map((kit) => kit.id);
      case 'material':
        return useEditorStore.getState().materials.map((material) => material.id);
      case 'building':
        return useEditorStore.getState().buildings.map((building) => building.id);
    }
  }, [kind]);

  const handleSubmit = useCallback(
    async ({ id, name }: { id: string; name: string }) => {
      const conceptId = qualifyResourceId(id, store.project?.idPrefix);
      switch (kind) {
        case 'biome': {
          fileSystem.placeResource(kind, conceptId, folderPath);
          const biome = await store.addIslandConcept(kind, { id: conceptId, name });
          onOpenDocument(createEditorResourceDocument({ type: kind, id: biome.id, name }), { pin: true });
          break;
        }
        case 'cutscene':
          store.createCutscene(id, name, folderPath);
          onOpenDocument(createEditorResourceDocument({ type: 'cutscene', id, name }), {
            pin: true,
          });
          break;
        case 'character':
          await store.addCharacter({ id, name, folderPath });
          onOpenDocument(createEditorResourceDocument({ type: 'character', id, name }), {
            pin: true,
          });
          break;
        case 'entity':
          await store.addEntityType({
            id,
            displayName: name,
            category: 'object',
            placeholderColor: '#888888',
            properties: [],
            folderPath,
          });
          onOpenDocument(createEditorResourceDocument({ type: 'entity', id, name }), {
            pin: true,
          });
          break;
        case 'item':
          await store.addItem({
            id,
            name,
            category: '',
            icon: '',
            description: '',
            maxStackSize: 99,
            folderPath,
          });
          onOpenDocument(createEditorResourceDocument({ type: 'item', id, name }), {
            pin: true,
          });
          break;
        case 'shop':
          await store.addShop({ id, name, buysGoods: false, offerings: [], folderPath });
          onOpenDocument(createEditorResourceDocument({ type: 'shop', id, name }), {
            pin: true,
          });
          break;
        case 'island-element': {
          fileSystem.placeResource(kind, conceptId, folderPath);
          const element = await store.addIslandConcept('island-element', {
            id: conceptId,
            name,
            tags: [],
            placement: { kind: 'population', footprint: 1, clearance: 0, blocksWalking: false },
          });
          onOpenDocument(createEditorResourceDocument({ type: kind, id: element.id, name }), {
            pin: true,
          });
          break;
        }
        case 'plant': {
          fileSystem.placeResource(kind, conceptId, folderPath);
          const plant = await store.addIslandConcept(kind, newPlant(conceptId, name));
          onOpenDocument(createEditorResourceDocument({ type: kind, id: plant.id, name }), { pin: true });
          break;
        }
        case 'plant-element': {
          fileSystem.placeResource(kind, conceptId, folderPath);
          const element = await store.addIslandConcept(kind, {
            id: conceptId, name, kind: 'ellipsoid', size: [0.6, 0.3, 0.4],
          });
          onOpenDocument(createEditorResourceDocument({ type: kind, id: element.id, name }), { pin: true });
          break;
        }
        case 'object': {
          // The tiles are picked in the object editor.
          const tileset = store.tilesets.values().next().value;
          if (!tileset) throw new Error('An object needs a tileset; create one first.');
          await store.addObject({
            formatVersion: 1,
            id,
            name,
            tilesetId: tileset.id,
            tiles: [],
            folderPath,
          });
          onOpenDocument(createEditorResourceDocument({ type: 'object', id, name }), {
            pin: true,
          });
          break;
        }
        case 'building-kit':
          // The manifest is chosen in the kit editor.
          await store.addBuildingKit({ formatVersion: 1, id, name, source: '', folderPath });
          onOpenDocument(createEditorResourceDocument({ type: 'building-kit', id, name }), {
            pin: true,
          });
          break;
        case 'material':
          // The texture is chosen in the material editor.
          await store.addMaterial({
            formatVersion: 1, id, name, category: 'wall', texture: '', tilePixels: [32, 32], folderPath,
          });
          onOpenDocument(createEditorResourceDocument({ type: 'material', id, name }), { pin: true });
          break;
        case 'building': {
          if (archetypeId) {
            const archetype = useEditorStore.getState().savedBuildings[archetypeId];
            const resolved = archetype && useResolvedKitsStore.getState().kits[archetype.kit];
            if (!resolved || resolved.status !== 'ready') {
              setGenerationError('The archetype needs a loaded 3D kit.');
              return;
            }
            let variant;
            try {
              const appearance = useEditorStore.getState().buildingKits.find(({ id }) => id === archetype.kit)?.appearance;
              variant = generateBuildingVariant(
                archetype,
                kitWithAppearance(resolved.kit, appearance),
                seed.trim() ? Number(seed) : NaN,
                { id, name, folderPath },
              );
            } catch (error) {
              setGenerationError(error instanceof Error ? error.message : String(error));
              return;
            }
            await store.addBuilding(variant);
          } else {
            const kitId = store.buildingKits[0]?.id;
            const resolved = kitId && useResolvedKitsStore.getState().kits[kitId];
            const kit = resolved && resolved.status === 'ready' ? resolved.kit : undefined;
            await store.addBuilding(newBuilding(id, name, folderPath, kitId, kit?.floors[0]));
          }
          onOpenDocument(createEditorResourceDocument({ type: 'building', id, name }), {
            pin: true,
          });
          break;
        }
      }

      onClose();
    },
    [archetypeId, folderPath, kind, onClose, onOpenDocument, seed, store],
  );

  return (
    <CreateItemDialog
      idPrefix={useEditorStore.getState().project?.idPrefix ?? 'base'}
      isOpen
      title={`New ${getEditorResourceTypeLabel(kind)}`}
      itemType={getEditorResourceTypeLabel(kind)}
      existingIds={existingIds}
      onClose={onClose}
      onSubmit={handleSubmit}
      additionalFields={
        archetypes.length > 0 && (
          <>
            <FormControl>
              <FormLabel>House archetype</FormLabel>
              <Select
                size="sm"
                value={archetypeId}
                onChange={(event) => {
                  setArchetypeId(event.target.value);
                  setGenerationError('');
                }}
              >
                <option value="">Start with a blank plan</option>
                {archetypes.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </FormControl>
            {archetypeId && (
              <FormControl isInvalid={Boolean(generationError)}>
                <FormLabel>Seed</FormLabel>
                <Input
                  size="sm"
                  inputMode="numeric"
                  value={seed}
                  onChange={(event) => {
                    setSeed(event.target.value);
                    setGenerationError('');
                  }}
                />
                <FormHelperText>The seed chooses a front window that fits the plan.</FormHelperText>
                <FormErrorMessage>{generationError}</FormErrorMessage>
              </FormControl>
            )}
          </>
        )
      }
    />
  );
};
