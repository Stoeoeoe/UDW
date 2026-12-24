import {
  FiBox,
  FiClock,
  FiCode,
  FiDatabase,
  FiMusic,
  FiFilm,
  FiGrid,
  FiHexagon,
  FiHome,
  FiDroplet,
  FiLayers,
  FiMap,
  FiSun,
  FiMessageSquare,
  FiPackage,
  FiSettings,
  FiShoppingBag,
  FiSliders,
  FiStar,
  FiUsers,
} from 'react-icons/fi';
import type { IconType } from 'react-icons';
import type { EditorLayout } from '../common/EditorDocumentFrame';
import type { WorkspaceDocument } from '../../types/workspace';
import type { EditorStore } from '../../store/useEditorStore';
import { kitPartName } from '../../lib/buildings/kitParts';

/** Adding a document kind requires choosing its shared layout and icon at compile time. */
export const documentPresentation: Record<
  WorkspaceDocument['kind'],
  { layout: EditorLayout; icon: IconType }
> = {
  location: { layout: 'canvas', icon: FiMap },
  terrain: { layout: 'form', icon: FiLayers },
  'island-planning': { layout: 'canvas', icon: FiSun },
  'island-element': { layout: 'form', icon: FiHexagon },
  'island-specification': { layout: 'canvas', icon: FiSun },
  biome: { layout: 'form', icon: FiLayers },
  plant: { layout: 'canvas', icon: FiLayers },
  'plant-element': { layout: 'form', icon: FiBox },
  tileset: { layout: 'canvas', icon: FiGrid },
  character: { layout: 'sequence', icon: FiUsers },
  characters: { layout: 'sequence', icon: FiUsers },
  entity: { layout: 'form', icon: FiBox },
  entities: { layout: 'form', icon: FiBox },
  item: { layout: 'form', icon: FiPackage },
  items: { layout: 'form', icon: FiPackage },
  shop: { layout: 'form', icon: FiShoppingBag },
  quest: { layout: 'canvas', icon: FiStar },
  object: { layout: 'canvas', icon: FiHexagon },
  'building-kit': { layout: 'canvas', icon: FiLayers },
  'kit-global': { layout: 'form', icon: FiLayers },
  'kit-part': { layout: 'form', icon: FiLayers },
  material: { layout: 'canvas', icon: FiDroplet },
  building: { layout: 'canvas', icon: FiHome },
  routine: { layout: 'sequence', icon: FiClock },
  dialogue: { layout: 'sequence', icon: FiMessageSquare },
  dialogues: { layout: 'sequence', icon: FiMessageSquare },
  cutscene: { layout: 'canvas', icon: FiFilm },
  cutscenes: { layout: 'canvas', icon: FiFilm },
  settings: { layout: 'utility', icon: FiSettings },
  configuration: { layout: 'utility', icon: FiSliders },
  data: { layout: 'utility', icon: FiDatabase },
  scripting: { layout: 'utility', icon: FiCode },
  music: { layout: 'form', icon: FiMusic },
};

/** Read live names so renaming a resource does not leave the document header stale. */
export function documentTitle(document: WorkspaceDocument, state: EditorStore): string {
  switch (document.kind) {
    case 'location':
      return state.maps.find((m) => m.id === document.mapId)?.name ?? document.label;
    case 'tileset':
      return state.tilesets.get(document.tilesetId)?.name ?? document.label;
    case 'character':
      return state.characters.find((c) => c.id === document.characterId)?.name ?? document.label;
    case 'entity':
      return (
        state.entityTypes.find((e) => e.id === document.entityTypeId)?.displayName ?? document.label
      );
    case 'item':
      return state.items.find((i) => i.id === document.itemId)?.name ?? document.label;
    case 'shop':
      return state.shops.find((s) => s.id === document.shopId)?.name ?? document.label;
    case 'quest':
      return state.quests.find((q) => q.id === document.questId)?.title ?? document.label;
    case 'object':
      return state.objects.find((o) => o.id === document.objectId)?.name ?? document.label;
    case 'island-element':
      return state.islandElements.find(({ id }) => id === document.elementId)?.name ?? document.label;
    case 'island-specification':
      return state.islandSpecifications.find(({ id }) => id === document.specificationId)?.name ?? document.label;
    case 'plant':
    case 'plant-element':
      return (document.kind === 'plant' ? state.plants : state.plantElements)
        .find(({ id }) => id === document.resourceId)?.name ?? document.label;
    case 'building-kit':
      return state.buildingKits.find((k) => k.id === document.kitId)?.name ?? document.label;
    case 'kit-part': {
      const kit = state.buildingKits.find((k) => k.id === document.kitId);
      const name = kit && kitPartName(kit, document.part);
      return kit && name ? `${kit.name} › ${name}` : document.label;
    }
    case 'material':
      return state.materials.find((m) => m.id === document.materialId)?.name ?? document.label;
    case 'building':
      return state.buildings.find((b) => b.id === document.buildingId)?.name ?? document.label;
    case 'dialogue':
      return state.dialogues.get(document.dialogueId)?.name ?? document.label;
    case 'cutscene':
      return state.cutsceneLabels[document.cutsceneId] || document.label;
    case 'routine': {
      const routine = state.routines.find((r) => r.id === document.routineId);
      return state.characters.find((c) => c.id === routine?.character)?.name ?? document.label;
    }
    default:
      return document.label;
  }
}
