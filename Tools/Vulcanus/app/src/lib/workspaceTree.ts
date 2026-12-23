import {
  Map as GameMap,
  Tileset,
  Character,
  EntityType,
  Item,
  Shop,
  DialogueDocument,
} from '../types/schema';
import { ResourceKind, WorkspaceTreeNode } from '../types/workspace';
import type { MusicCueSummary } from './musicApi';
import {
  listLocationDescriptors,
  listTilesetDescriptors,
  listCharacterDescriptors,
  listEntityDescriptors,
  listItemDescriptors,
  listShopDescriptors,
  listRoutineDescriptors,
  listQuestDescriptors,
  listObjectDescriptors,
  listIslandElementDescriptors,
  listIslandArchetypeDescriptors,
  listPlantDescriptors,
  listBuildingKitDescriptors,
  listMaterialDescriptors,
  listBuildingDescriptors,
  listDialogueDescriptors,
  listMusicDescriptors,
  listTerrainDescriptors,
  listCutsceneDescriptors,
  ResourceDescriptor,
} from './resourceAdapters';
import { createWorkspaceScreenDocument } from './workspaceRouting';
import { kitPartNodes } from './buildings/kitParts';

// ─── Public input shape ───────────────────────────────────────────────────────

export interface WorkspaceTreeInput {
  maps: GameMap[];
  tilesets: Map<string, Tileset>;
  characters: Character[];
  entityTypes: EntityType[];
  items: Item[];
  shops: Shop[];
  quests?: import('../types/quest').Quest[];
  objects?: import('../types/object').ObjectDefinition[];
  islandElements?: import('./islandPlanningModel').IslandElementDefinition[];
  islandSpecifications?: import('./islandPlanningModel').IslandSpecification[];
  plants?: import('./plants').Plant[];
  plantElements?: import('./plants').PlantElement[];
  buildingKits?: import('../types/building').BuildingKit[];
  materials?: import('./buildings/buildingMaterial').BuildingMaterial[];
  buildings?: import('../types/building').Building[];
  routines: import('../types/routine').Routine[];
  dialogues: DialogueDocument[];
  cutscenes?: import('../types/cutscene').Cutscene[];
  cutsceneLabels?: Record<string, string>;
  cutsceneFolders?: Record<string, string>;
  musicCues?: MusicCueSummary[];
  terrainSurfaces?: { id: string; material: string; tiles: string }[];
  terrainRockTypes?: { id: string; name: string }[];
}

// ─── Tree builder ─────────────────────────────────────────────────────────────

export function buildWorkspaceTree(input: WorkspaceTreeInput): WorkspaceTreeNode[] {
  const locationNodes = buildResourceSection(
    'location',
    'Locations',
    'locations',
    listLocationDescriptors(input.maps),
    'location',
  );

  const tilesetNodes = buildResourceSection(
    'tileset',
    'Tilesets',
    'tilesets',
    listTilesetDescriptors(input.tilesets),
    'tileset',
  );

  const characterNodes = buildResourceSection(
    'character',
    'Characters',
    'characters',
    listCharacterDescriptors(input.characters),
    'characters',
  );

  const entityNodes = buildResourceSection(
    'entity',
    'Entities',
    'entities',
    listEntityDescriptors(input.entityTypes),
    'entities',
  );

  const itemNodes = buildResourceSection(
    'item',
    'Items',
    'items',
    listItemDescriptors(input.items),
    'items',
  );

  const shopNodes = buildResourceSection(
    'shop',
    'Shops',
    'shops',
    listShopDescriptors(input.shops),
    'shops',
  );

  const routineNodes = buildResourceSection(
    'routine',
    'Routines',
    'routines',
    listRoutineDescriptors(input.routines, input.characters),
    'routines',
  );

  const dialogueNodes = buildResourceSection(
    'dialogue',
    'Dialogues',
    'dialogues',
    listDialogueDescriptors(input.dialogues),
    'dialogues',
  );

  return [
    locationNodes,
    ...(input.terrainSurfaces?.length ? [buildTerrainSection(input.terrainSurfaces, input.terrainRockTypes ?? [])] : []),
    buildResourceSection(
      'island-specification',
      'Island Archetypes',
      'island-planning',
      listIslandArchetypeDescriptors(input.islandSpecifications ?? []),
      'island-planning',
    ),
    {
      id: 'island-planning',
      kind: 'leaf',
      label: 'Island Planning',
      icon: 'island-planning',
      document: createWorkspaceScreenDocument('island-planning'),
    },
    buildResourceSection(
      'island-element', 'Island Elements', 'island-elements',
      listIslandElementDescriptors(input.islandElements ?? []), 'island-elements',
    ),
    tilesetNodes,
    buildResourceSection('plant', 'Plants', 'objects', listPlantDescriptors('plant', input.plants ?? []), 'objects'),
    buildResourceSection(
      'plant-element', 'Plant Elements', 'objects',
      listPlantDescriptors('plant-element', input.plantElements ?? []), 'objects',
    ),
    buildResourceSection(
      'object',
      'Objects',
      'objects',
      listObjectDescriptors(input.objects ?? []),
      'objects',
    ),
    buildResourceSection(
      'building',
      'Buildings',
      'buildings',
      listBuildingDescriptors(input.buildings ?? []),
      'buildings',
    ),
    buildKitSection(input.buildingKits ?? []),
    buildResourceSection(
      'material',
      'Materials',
      'materials',
      listMaterialDescriptors(input.materials ?? []),
      'materials',
    ),
    characterNodes,
    entityNodes,
    itemNodes,
    shopNodes,
    routineNodes,
    buildResourceSection(
      'quest',
      'Quests',
      'quests',
      listQuestDescriptors(input.quests ?? []),
      'quests',
    ),
    dialogueNodes,
    buildResourceSection(
      'cutscene',
      'Cutscenes',
      'cutscene',
      listCutsceneDescriptors(input.cutscenes ?? [], input.cutsceneLabels, input.cutsceneFolders),
      'cutscene',
    ),
    buildResourceSection(
      'music',
      'Music',
      'music',
      listMusicDescriptors(input.musicCues ?? []),
      'music',
    ),
    {
      id: 'data',
      kind: 'leaf',
      label: 'Data',
      icon: 'data',
      document: createWorkspaceScreenDocument('data'),
    },
    {
      id: 'scripting',
      kind: 'leaf',
      label: 'Scripting',
      icon: 'scripting',
      document: createWorkspaceScreenDocument('scripting'),
    },
    {
      id: 'settings',
      kind: 'leaf',
      label: 'Settings',
      icon: 'settings',
      document: {
        kind: 'settings',
        label: 'Settings',
        saveUnitId: 'settings',
      },
    },
    {
      id: 'config',
      kind: 'leaf',
      label: 'Configuration',
      icon: 'configuration',
      document: {
        kind: 'configuration',
        label: 'Configuration',
        saveUnitId: 'configuration',
        configTab: 'terrain',
      },
    },
  ];
}

// ─── Section builder ──────────────────────────────────────────────────────────

function buildTerrainSection(surfaces: NonNullable<WorkspaceTreeInput['terrainSurfaces']>,
  rockTypes: NonNullable<WorkspaceTreeInput['terrainRockTypes']>): WorkspaceTreeNode {
  const group = buildResourceSection('terrain', 'Terrain', 'terrain', listTerrainDescriptors(surfaces, rockTypes), 'terrain');
  return { ...group, children: [
    { id: 'terrain:palette', kind: 'leaf', label: 'Terrain Palette', icon: 'terrain', document: createWorkspaceScreenDocument('terrain') },
    ...(group.children ?? []),
  ] };
}

/** The kits, after the settings every kit laid from the same manifest shares. */
function buildKitSection(kits: NonNullable<WorkspaceTreeInput['buildingKits']>): WorkspaceTreeNode {
  const group = buildResourceSection('building-kit', 'Kits', 'kits', listBuildingKitDescriptors(kits), 'kits');
  // Each kit's row holds its parts, such as the interior's room kinds, below it.
  const withParts = (node: WorkspaceTreeNode): WorkspaceTreeNode => {
    if (node.children) return { ...node, children: node.children.map(withParts) };
    const { document } = node;
    const kit = document?.kind === 'building-kit' ? kits.find(({ id }) => id === document.kitId) : undefined;
    return kit ? { ...node, children: kitPartNodes(kit) } : node;
  };
  return { ...group, children: [
    { id: 'kits:global', kind: 'leaf', label: 'Global', icon: 'kits', document: createWorkspaceScreenDocument('kit-global') },
    ...(group.children ?? []).map(withParts),
  ] };
}

function buildResourceSection(
  resourceKind: ResourceKind,
  label: string,
  icon: string,
  descriptors: ResourceDescriptor[],
  leafIcon: string,
): WorkspaceTreeNode {
  const groupId = `group:${getResourceGroupIdSuffix(resourceKind)}`;
  const sorted = descriptors.slice().sort((a, b) => a.name.localeCompare(b.name));

  return {
    id: groupId,
    kind: 'group',
    label,
    icon,
    resourceKind,
    defaultExpanded: true,
    children: buildFolderChildren('', resourceKind, sorted, '', leafIcon),
  };
}

// ─── Folder partitioning ──────────────────────────────────────────────────────

function buildFolderChildren(
  _parentId: string,
  resourceKind: ResourceKind,
  descriptors: ResourceDescriptor[],
  currentPath: string,
  leafIcon: string,
): WorkspaceTreeNode[] {
  const directItems: ResourceDescriptor[] = [];
  const subfolderMap = new globalThis.Map<string, ResourceDescriptor[]>();

  for (const descriptor of descriptors) {
    const rel = getRelativePath(descriptor.folderPath, currentPath);
    if (!rel) {
      directItems.push(descriptor);
      continue;
    }

    const topSegment = rel.split('/')[0];
    if (!subfolderMap.has(topSegment)) subfolderMap.set(topSegment, []);
    subfolderMap.get(topSegment)!.push(descriptor);
  }

  const folderNodes: WorkspaceTreeNode[] = Array.from(subfolderMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([segment, children]) => {
      const folderPath = currentPath ? `${currentPath}/${segment}` : segment;
      const folderId = `folder:${resourceKind}:${folderPath}`;
      return {
        id: folderId,
        kind: 'folder' as const,
        label: segment,
        icon: 'folder',
        resourceKind,
        children: buildFolderChildren('', resourceKind, children, folderPath, leafIcon),
      };
    });

  const leafNodes: WorkspaceTreeNode[] = directItems.map((descriptor) =>
    buildResourceLeaf(descriptor, leafIcon),
  );

  return [...folderNodes, ...leafNodes];
}

function getRelativePath(folderPath: string, currentPath: string): string {
  if (!folderPath) return '';
  if (!currentPath) return folderPath;
  if (folderPath === currentPath) return '';
  if (folderPath.startsWith(currentPath + '/')) {
    return folderPath.slice(currentPath.length + 1);
  }
  return '';
}

function buildResourceLeaf(descriptor: ResourceDescriptor, icon: string): WorkspaceTreeNode {
  return {
    id: getLeafNodeId(descriptor),
    kind: 'leaf',
    label: descriptor.name,
    icon,
    resourceIcon: descriptor.resourceIcon,
    resourceKind: descriptor.kind,
    document: descriptor.document,
  };
}

export function getLeafNodeId(descriptor: ResourceDescriptor): string {
  return `${descriptor.kind}:${descriptor.id}`;
}

function getResourceGroupIdSuffix(resourceKind: ResourceKind): string {
  switch (resourceKind) {
    case 'terrain':
      return 'terrain';
    case 'location':
      return 'locations';
    case 'tileset':
      return 'tilesets';
    case 'character':
      return 'characters';
    case 'entity':
      return 'entities';
    case 'item':
      return 'items';
    case 'shop':
      return 'shops';
    case 'quest':
      return 'quests';
    case 'object':
      return 'objects';
    case 'island-element':
      return 'island-elements';
    case 'island-specification':
      return 'island-specifications';
    case 'plant':
      return 'plants';
    case 'plant-element':
      return 'plant-elements';
    case 'building-kit':
      return 'kits';
    case 'material':
      return 'materials';
    case 'building':
      return 'buildings';
    case 'routine':
      return 'routines';
    case 'cutscene':
      return 'cutscenes';
    case 'dialogue':
      return 'dialogues';
    case 'music':
      return 'music';
  }
}

// ─── Helpers used by App.tsx ──────────────────────────────────────────────────

export function collectDefaultExpandedNodeIds(nodes: WorkspaceTreeNode[]): string[] {
  const collected: string[] = [];
  for (const node of nodes) {
    if (node.defaultExpanded) {
      collected.push(node.id);
    }
    if (node.children?.length) {
      collected.push(...collectDefaultExpandedNodeIds(node.children));
    }
  }
  return collected;
}

export function findFirstDocument(
  nodes: WorkspaceTreeNode[],
  predicate: (node: WorkspaceTreeNode) => boolean,
): WorkspaceTreeNode | null {
  for (const node of nodes) {
    if (node.document && predicate(node)) {
      return node;
    }
    if (node.children?.length) {
      const child = findFirstDocument(node.children, predicate);
      if (child) return child;
    }
  }
  return null;
}
