import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Box,
  Divider,
  FormControl,
  FormErrorMessage,
  FormHelperText,
  Input,
  Portal,
  Select,
  Text,
  VStack,
  useToast,
} from '@chakra-ui/react';
import { CreateItemDialog } from '../common/CreateItemDialog';
import { FormLabel } from '../common/FormLabel';
import {
  canCreateResourceKind,
  normalizeFolderPath,
  renameResourceFolder,
  setResourceFolderPath,
} from '../../lib/resourceAdapters';
import {
  canDeleteEditorResourceDocument,
  canRenameEditorResourceDocument,
  canRevealEditorResourceDocument,
  createEditorResourceDocument,
  getEditorResourceFolderPath,
  getEditorResourceFileExplorerPath,
  getEditorResourceDocumentId,
  getEditorResourceTypeLabel,
  renameEditorResourceDocument,
} from '../../lib/editorResourceTypes';
import { useEditorStore } from '../../store/useEditorStore';
import { useResolvedKitsStore } from '../../store/useResolvedKitsStore';
import { qualifyResourceId } from '../../lib/resourceIds';
import { newBuilding } from '../../lib/buildings/newBuilding';
import { generateBuildingVariant } from '../../lib/buildings/buildingVariant';
import { appearanceSchema } from '../../lib/buildings/kitAppearance';
import { ResourceKind, WorkspaceDocument, WorkspaceTreeNode } from '../../types/workspace';

export interface ContextMenuState {
  node: WorkspaceTreeNode;
  x: number;
  y: number;
}

interface WorkspaceContextMenuProps {
  state: ContextMenuState | null;
  onClose: () => void;
  onOpenDocument: (document: WorkspaceDocument, options?: { pin?: boolean }) => void;
  onDeleteResource: (node: WorkspaceTreeNode) => void;
  onCreateResource: (
    kind:
      | 'location'
      | 'tileset'
      | 'character'
      | 'entity'
      | 'item'
      | 'shop'
      | 'routine'
      | 'quest'
      | 'object'
      | 'island-element'
      | 'plant'
      | 'plant-element'
      | 'building-kit'
      | 'material'
      | 'building'
      | 'dialogue'
      | 'cutscene',
    folderPath: string,
  ) => void;
}

export const WorkspaceContextMenu: React.FC<WorkspaceContextMenuProps> = ({
  state,
  onClose,
  onOpenDocument,
  onDeleteResource,
  onCreateResource,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const toast = useToast();

  useEffect(() => {
    if (!state) return;

    const handleClick = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };

    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [state, onClose]);

  const menuItems = useMemo(() => {
    if (!state) return [];
    return buildMenuItems(state.node, onOpenDocument, onClose, onCreateResource, onDeleteResource);
  }, [onClose, onCreateResource, onOpenDocument, onDeleteResource, state]);

  if (!state || menuItems.length === 0) return null;

  return (
    <Portal>
      <Box
        ref={menuRef}
        position="fixed"
        top={`${state.y}px`}
        left={`${state.x}px`}
        zIndex={9999}
        bg="editorPanelBg"
        border="1px"
        borderColor="editorShellBorder"
        borderRadius="md"
        boxShadow="xl"
        minW="220px"
        py={1}
        onContextMenu={(event) => event.preventDefault()}
      >
        <VStack align="stretch" spacing={0}>
          {menuItems.map((item) =>
            item.kind === 'divider' ? (
              <Divider key={item.key} borderColor="whiteAlpha.100" />
            ) : (
              <MenuItem
                key={item.key}
                onClick={() => {
                  void Promise.resolve()
                    .then(item.onClick)
                    .catch((error: unknown) => {
                      toast({
                        title: `${item.label} failed`,
                        description: error instanceof Error ? error.message : String(error),
                        status: 'error',
                        isClosable: true,
                      });
                    });
                }}
                color={item.color}
              >
                {item.label}
              </MenuItem>
            ),
          )}
        </VStack>
      </Box>
    </Portal>
  );
};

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
      switch (kind) {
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
          const element = await store.addIslandConcept('island-element', {
            id: qualifyResourceId(id, store.project?.idPrefix),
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
          const plant = await store.addIslandConcept(kind, newPlant(qualifyResourceId(id, store.project?.idPrefix), name));
          onOpenDocument(createEditorResourceDocument({ type: kind, id: plant.id, name }), { pin: true });
          break;
        }
        case 'plant-element': {
          const element = await store.addIslandConcept(kind, {
            id: qualifyResourceId(id, store.project?.idPrefix), name, kind: 'ellipsoid', size: [0.6, 0.3, 0.4],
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
                appearance ? { ...resolved.kit, appearance: appearanceSchema.parse(appearance) } : resolved.kit,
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
      title={`New ${kindLabel(kind)}`}
      itemType={kindLabel(kind)}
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

type MenuDefinition =
  | {
      kind: 'item';
      key: string;
      label: string;
      color?: string;
      onClick: () => void | Promise<void>;
    }
  | {
      kind: 'divider';
      key: string;
    };

function buildMenuItems(
  node: WorkspaceTreeNode,
  onOpenDocument: (document: WorkspaceDocument, options?: { pin?: boolean }) => void,
  onClose: () => void,
  onCreateResource: (
    kind:
      | 'location'
      | 'tileset'
      | 'character'
      | 'entity'
      | 'item'
      | 'shop'
      | 'routine'
      | 'quest'
      | 'object'
      | 'island-element'
      | 'plant'
      | 'plant-element'
      | 'building-kit'
      | 'material'
      | 'building'
      | 'dialogue'
      | 'cutscene',
    folderPath: string,
  ) => void,
  onDeleteResource: (node: WorkspaceTreeNode) => void,
): MenuDefinition[] {
  const items: MenuDefinition[] = [];
  const resourceKind = node.resourceKind ?? null;
  const folderPathForNode = getNodeFolderPath(node);
  const canCreate = Boolean(resourceKind && canCreateResourceKind(resourceKind));
  const canRenameLeaf = canRenameEditorResourceDocument(node.document);
  const canRenameFolder = Boolean(node.kind === 'folder' && resourceKind && folderPathForNode);
  const canDeleteLeaf = canDeleteEditorResourceDocument(node.document);
  const canMoveLeaf = Boolean(
    node.document &&
    resourceKind &&
    resourceKind !== 'island-element' &&
    resourceKind !== 'plant' &&
    resourceKind !== 'plant-element' &&
    resourceKind !== 'island-specification',
  );
  const canReveal = canRevealEditorResourceDocument(node.document);

  if ((node.kind === 'group' || node.kind === 'folder') && canCreate) {
    items.push({
      kind: 'item',
      key: 'create',
      label: `New ${kindLabel(resourceKind!)}...`,
      onClick: () => {
        onCreateResource(
          resourceKind as
            | 'location'
            | 'tileset'
            | 'character'
            | 'entity'
            | 'item'
            | 'shop'
            | 'routine'
            | 'quest'
            | 'object'
            | 'island-element'
            | 'plant'
            | 'plant-element'
            | 'building-kit'
            | 'material'
            | 'building'
            | 'dialogue'
            | 'cutscene',
          folderPathForNode,
        );
        onClose();
      },
    });
  }

  if (node.document) {
    items.push({
      kind: 'item',
      key: 'open',
      label: 'Open',
      onClick: () => {
        onOpenDocument(node.document!, { pin: true });
        onClose();
      },
    });
  }

  if (canRenameLeaf || canRenameFolder) {
    items.push({
      kind: 'item',
      key: 'rename',
      label: node.kind === 'folder' ? 'Rename Folder' : 'Rename',
      onClick: async () => {
        await handleRename(node, resourceKind, folderPathForNode);
        onClose();
      },
    });
  }

  if (canDeleteLeaf) {
    items.push({
      kind: 'item',
      key: 'delete',
      label: 'Delete',
      color: 'red.300',
      onClick: () => {
        onDeleteResource(node);
        onClose();
      },
    });
  }

  if (canMoveLeaf) {
    items.push({
      kind: 'item',
      key: 'move',
      label: 'Move to Folder...',
      onClick: async () => {
        if (!node.document || !resourceKind) return;
        const target = prompt('Move to folder (empty = root):', folderPathForNode);
        if (target === null) return;
        const id = getDocumentResourceId(node.document);
        if (!id) return;
        await setResourceFolderPath(resourceKind, id, target);
        onClose();
      },
    });
  }

  const hasSecondaryGroup = canReveal || Boolean(node.document);
  if (items.length > 0 && hasSecondaryGroup) {
    items.push({ kind: 'divider', key: 'divider:secondary' });
  }

  if (canReveal) {
    items.push({
      kind: 'item',
      key: 'reveal',
      label: 'Reveal in File Explorer',
      onClick: async () => {
        onClose();
        await handleReveal(node);
      },
    });
  }

  if (node.document) {
    items.push({
      kind: 'item',
      key: 'copy-id',
      label: 'Copy ID',
      onClick: () => {
        const id = getDocumentResourceId(node.document);
        if (id) {
          void navigator.clipboard.writeText(id);
        }
        onClose();
      },
    });
  }

  return items;
}

async function handleRename(
  node: WorkspaceTreeNode,
  resourceKind: ResourceKind | null,
  folderPathForNode: string,
): Promise<void> {
  if (node.kind === 'folder' && resourceKind) {
    const currentFolderPath = folderPathForNode;
    const currentName = currentFolderPath.split('/').pop() ?? currentFolderPath;
    const nextName = prompt('Rename folder to:', currentName)?.trim();
    if (!nextName || nextName === currentName) return;

    const parentPath = currentFolderPath.split('/').slice(0, -1).join('/');
    const nextFolderPath = normalizeFolderPath(parentPath ? `${parentPath}/${nextName}` : nextName);
    await renameResourceFolder(resourceKind, currentFolderPath, nextFolderPath);
    return;
  }

  if (!node.document) return;

  const nextName = prompt('Rename to:', node.label)?.trim();
  if (!nextName || nextName === node.label) return;

  await renameEditorResourceDocument(node.document, nextName);
}

async function handleReveal(node: WorkspaceTreeNode): Promise<void> {
  if (!node.document) return;

  const projectPath = useEditorStore.getState().projectPath;
  if (!projectPath || !('ipcRenderer' in window)) return;

  const relativePath = getEditorResourceFileExplorerPath(node.document);

  if (relativePath) {
    await window.ipcRenderer.invoke('app:reveal-in-explorer', { projectPath, relativePath });
  }
}

const MenuItem: React.FC<{ onClick: () => void; color?: string; children: React.ReactNode }> = ({
  onClick,
  color,
  children,
}) => (
  <Box
    px={3}
    py={1.5}
    cursor="pointer"
    color={color ?? 'editorText'}
    fontSize="sm"
    _hover={{ bg: 'editorHoverBg' }}
    onClick={onClick}
  >
    <Text>{children}</Text>
  </Box>
);

function getNodeFolderPath(node: WorkspaceTreeNode): string {
  if (node.kind === 'folder') {
    return normalizeFolderPath(node.id.replace(/^folder:[^:]+:/, ''));
  }
  if (node.kind === 'leaf' && node.document) {
    return normalizeFolderPath(getLeafFolderPath(node.document));
  }
  return '';
}

function getLeafFolderPath(document: WorkspaceDocument): string {
  return getEditorResourceFolderPath(document);
}

function getDocumentResourceId(document: WorkspaceDocument | undefined): string {
  return getEditorResourceDocumentId(document) ?? '';
}

function kindLabel(kind: ResourceKind): string {
  return getEditorResourceTypeLabel(kind);
}
import { newPlant } from '../../lib/plants';
