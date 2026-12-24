import { routineLabel } from './routines';
import { Map as GameMap } from '../types/schema';
import { createEditorResourceDocument } from './editorResourceTypes';
import {
  WorkspaceConfigTab,
  WorkspaceDocument,
  WorkspaceProjectSnapshot,
  WorkspaceScreenKind,
} from '../types/workspace';
import { kitPartDocument, kitPartKey, kitPartName, parseKitPartKey } from './buildings/kitParts';

const CONFIG_TABS = new Set<WorkspaceConfigTab>([
  'terrain',
  'metadata',
  'layers',
  'locations',
  'itemclasses',
  'emotions',
  'tags',
]);

export function createLocationDocument(
  map: GameMap,
  variationId: string | null = null,
): WorkspaceDocument {
  const document = createEditorResourceDocument({
    type: 'location',
    id: map.id,
    name: map.name,
  }) as Extract<WorkspaceDocument, { kind: 'location' }>;

  return {
    ...document,
    variationId,
  };
}

export function createWorkspaceScreenDocument(kind: WorkspaceScreenKind): WorkspaceDocument {
  switch (kind) {
    case 'terrain':
      return { kind, label: 'Terrain Palette', saveUnitId: kind };
    case 'island-planning':
      return { kind, label: 'Island Planning', saveUnitId: kind };
    case 'kit-global':
      return { kind, label: 'Global kit settings', saveUnitId: kind };
    case 'data':
      return { kind, label: 'Data', saveUnitId: 'configuration' };
    case 'cutscenes':
      return { kind, label: 'Cutscenes', saveUnitId: 'cutscenes' };
    case 'entities':
      return {
        kind,
        label: 'Entities',
        saveUnitId: 'configuration',
      };
    case 'characters':
      return {
        kind,
        label: 'Characters',
        saveUnitId: 'characters',
      };
    case 'items':
      return {
        kind,
        label: 'Items',
        saveUnitId: 'items',
      };
    case 'dialogues':
      return {
        kind,
        label: 'Dialogues',
        saveUnitId: 'dialogues',
      };
    case 'scripting':
      return {
        kind,
        label: 'Scripting',
        saveUnitId: 'configuration',
      };
  }
}

export function documentToHash(document: WorkspaceDocument): string {
  const params = new URLSearchParams();

  switch (document.kind) {
    case 'location':
      params.set('doc', 'location');
      params.set('id', document.mapId);
      break;
    case 'tileset':
      params.set('doc', 'tileset');
      params.set('id', document.tilesetId);
      break;
    case 'settings':
      params.set('doc', 'settings');
      break;
    case 'configuration':
      params.set('doc', 'config');
      if (document.configTab) params.set('tab', document.configTab);
      break;
    case 'character':
      params.set('doc', 'character');
      params.set('id', document.characterId);
      break;
    case 'entity':
      params.set('doc', 'entity');
      params.set('id', document.entityTypeId);
      break;
    case 'item':
      params.set('doc', 'item');
      params.set('id', document.itemId);
      break;
    case 'shop':
      params.set('doc', 'shop');
      params.set('id', document.shopId);
      break;
    case 'quest':
      params.set('doc', 'quest');
      params.set('id', document.questId);
      break;
    case 'object':
      params.set('doc', 'object');
      params.set('id', document.objectId);
      break;
    case 'island-element':
      params.set('doc', 'island-element');
      params.set('id', document.elementId);
      break;
    case 'plant':
    case 'plant-element':
    case 'biome':
      params.set('doc', document.kind);
      params.set('id', document.resourceId);
      break;
    case 'island-specification':
      params.set('doc', 'island-specification');
      params.set('id', document.specificationId);
      break;
    case 'building-kit':
      params.set('doc', 'building-kit');
      params.set('id', document.kitId);
      break;
    case 'kit-part':
      params.set('doc', 'kit-part');
      params.set('id', document.kitId);
      params.set('part', kitPartKey(document.part));
      break;
    case 'material':
      params.set('doc', 'material');
      params.set('id', document.materialId);
      break;
    case 'building':
      params.set('doc', 'building');
      params.set('id', document.buildingId);
      break;
    case 'routine':
      params.set('doc', 'routine');
      params.set('id', document.routineId);
      break;
    case 'cutscene':
      params.set('doc', 'cutscene');
      params.set('id', document.cutsceneId);
      break;
    case 'music':
      params.set('doc', 'music');
      params.set('id', document.cueId);
      break;
    case 'dialogue':
      params.set('doc', 'dialogue');
      params.set('id', document.dialogueId);
      break;
    case 'entities':
    case 'characters':
    case 'items':
    case 'dialogues':
    case 'cutscenes':
    case 'scripting':
    case 'data':
    case 'island-planning':
    case 'kit-global':
      params.set('doc', document.kind);
      break;
    case 'terrain':
      params.set('doc', document.kind);
      if (document.surfaceId) params.set('id', document.surfaceId);
      break;
  }

  return `#/?${params.toString()}`;
}

export function documentFromHash(
  hash: string,
  snapshot: WorkspaceProjectSnapshot,
): WorkspaceDocument | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const query = raw.startsWith('/?') ? raw.slice(2) : raw.startsWith('?') ? raw.slice(1) : '';
  const params = new URLSearchParams(query);
  const doc = params.get('doc');

  if (!doc) return null;

  if (doc === 'location-overview' || doc === 'location') {
    const mapId = params.get('id');
    if (!mapId) return null;
    const map = snapshot.maps.find((entry) => entry.id === mapId);
    if (!map) return null;
    const variant = params.get('variant');
    const resolvedVariant =
      variant && variant !== 'base' && map.variations?.some((entry) => entry.id === variant)
        ? variant
        : null;
    return createLocationDocument(map, resolvedVariant);
  }

  if (doc === 'tileset') {
    const tilesetId = params.get('id');
    if (!tilesetId || !snapshot.tilesets.has(tilesetId)) return null;
    const tileset = snapshot.tilesets.get(tilesetId);
    return createEditorResourceDocument({
      type: 'tileset',
      id: tilesetId,
      name: tileset?.name ?? tilesetId,
    });
  }

  if (doc === 'settings') {
    return {
      kind: 'settings',
      label: 'Settings',
      saveUnitId: 'settings',
    };
  }

  if (doc === 'config') {
    const rawTab = params.get('tab');
    const configTab =
      rawTab && CONFIG_TABS.has(rawTab as WorkspaceConfigTab)
        ? (rawTab as WorkspaceConfigTab)
        : 'terrain';
    return {
      kind: 'configuration',
      label: 'Configuration',
      saveUnitId: 'configuration',
      configTab,
    };
  }

  if (doc === 'character') {
    const characterId = params.get('id');
    if (!characterId) return null;
    const character = snapshot.characters?.find((a) => a.id === characterId);
    if (!character) return null;
    return createEditorResourceDocument({
      type: 'character',
      id: character.id,
      name: character.name,
    });
  }

  if (doc === 'entity') {
    const entityTypeId = params.get('id');
    if (!entityTypeId) return null;
    const et = snapshot.entityTypes?.find((e) => e.id === entityTypeId);
    if (!et) return null;
    return createEditorResourceDocument({
      type: 'entity',
      id: et.id,
      name: et.displayName,
    });
  }

  if (doc === 'item') {
    const itemId = params.get('id');
    if (!itemId) return null;
    const item = snapshot.items?.find((i) => i.id === itemId);
    if (!item) return null;
    return createEditorResourceDocument({
      type: 'item',
      id: item.id,
      name: item.name,
    });
  }

  if (doc === 'shop') {
    const shop = snapshot.shops?.find((entry) => entry.id === params.get('id'));
    return shop
      ? createEditorResourceDocument({ type: 'shop', id: shop.id, name: shop.name })
      : null;
  }

  if (doc === 'music') {
    // The cue list loads separately from the project, so trust well-formed IDs here.
    const cueId = params.get('id');
    return cueId?.includes(':')
      ? createEditorResourceDocument({ type: 'music', id: cueId, name: cueId })
      : null;
  }

  if (doc === 'object') {
    const object = snapshot.objects?.find((entry) => entry.id === params.get('id'));
    return object
      ? createEditorResourceDocument({ type: 'object', id: object.id, name: object.name })
      : null;
  }
  if (doc === 'island-element') {
    const element = snapshot.islandElements?.find(({ id }) => id === params.get('id'));
    return element ? createEditorResourceDocument({ type: doc, id: element.id, name: element.name }) : null;
  }
  if (doc === 'biome') {
    const biome = snapshot.biomes?.find(({ id }) => id === params.get('id'));
    return biome ? createEditorResourceDocument({ type: doc, id: biome.id, name: biome.name }) : null;
  }
  if (doc === 'plant' || doc === 'plant-element') {
    const resource = (doc === 'plant' ? snapshot.plants : snapshot.plantElements)?.find(({ id }) => id === params.get('id'));
    return resource ? createEditorResourceDocument({ type: doc, id: resource.id, name: resource.name }) : null;
  }
  if (doc === 'island-specification') {
    const specification = snapshot.islandSpecifications?.find(({ id }) => id === params.get('id'));
    return specification
      ? createEditorResourceDocument({ type: doc, id: specification.id, name: specification.name })
      : null;
  }
  if (doc === 'quest') {
    const quest = snapshot.quests?.find((q) => q.id === params.get('id'));
    return quest
      ? createEditorResourceDocument({ type: 'quest', id: quest.id, name: quest.title })
      : null;
  }
  if (doc === 'building-kit') {
    const kit = snapshot.buildingKits?.find((entry) => entry.id === params.get('id'));
    return kit
      ? createEditorResourceDocument({ type: 'building-kit', id: kit.id, name: kit.name })
      : null;
  }
  if (doc === 'kit-part') {
    const kit = snapshot.buildingKits?.find((entry) => entry.id === params.get('id'));
    const part = parseKitPartKey(params.get('part') ?? '');
    return kit && part && kitPartName(kit, part) ? kitPartDocument(kit, part) : null;
  }
  if (doc === 'material') {
    const material = snapshot.materials?.find((entry) => entry.id === params.get('id'));
    return material
      ? createEditorResourceDocument({ type: 'material', id: material.id, name: material.name })
      : null;
  }
  if (doc === 'building') {
    const building = snapshot.buildings?.find((entry) => entry.id === params.get('id'));
    return building
      ? createEditorResourceDocument({ type: 'building', id: building.id, name: building.name })
      : null;
  }
  if (doc === 'routine') {
    const routine = snapshot.routines?.find((entry) => entry.id === params.get('id'));
    return routine
      ? createEditorResourceDocument({
          type: 'routine',
          id: routine.id,
          name: routineLabel(routine, snapshot.characters ?? []),
        })
      : null;
  }

  if (doc === 'cutscene') {
    const scene = snapshot.cutscenes?.find((scene) => scene.id === params.get('id'));
    return scene
      ? createEditorResourceDocument({
          type: 'cutscene',
          id: scene.id,
          name: snapshot.cutsceneLabels?.[scene.id] || scene.id,
        })
      : null;
  }

  if (doc === 'dialogue') {
    const dialogueId = params.get('id');
    if (!dialogueId) return null;
    const dialogue = snapshot.dialogues?.find((d) => d.id === dialogueId);
    if (!dialogue) return null;
    return createEditorResourceDocument({
      type: 'dialogue',
      id: dialogue.id,
      name: dialogue.name,
    });
  }

  if (doc === 'terrain' && params.get('id')) {
    const surfaceId = params.get('id')!;
    const name = surfaceId.split(':').at(-1)!.replaceAll('-', ' ');
    return { kind: 'terrain', surfaceId, label: name.charAt(0).toUpperCase() + name.slice(1), saveUnitId: `terrain:${surfaceId}` };
  }

  if (
    doc === 'cutscenes' ||
    doc === 'entities' ||
    doc === 'characters' ||
    doc === 'items' ||
    doc === 'dialogues' ||
    doc === 'scripting' ||
    doc === 'data' ||
    doc === 'terrain' ||
    doc === 'island-planning' ||
    doc === 'kit-global'
  ) {
    return createWorkspaceScreenDocument(doc);
  }

  if (doc === 'legacy') {
    const mode = params.get('mode');
    if (
      mode === 'entities' ||
      mode === 'characters' ||
      mode === 'items' ||
      mode === 'dialogues' ||
      mode === 'scripting'
    ) {
      return createWorkspaceScreenDocument(mode);
    }
  }

  return null;
}
