import { buildPlant } from '../../lib/plantGeometry';
import { assembleArchitectureShell, kitWithAppearance } from '../../lib/buildings/architectureKit';
import { projectGameLight } from '../../lib/gameLight';
import { objectSize } from '../../lib/objects';
import type { EditorStore } from '../../store/useEditorStore';
import { useEditorStore } from '../../store/useEditorStore';
import { useResolvedKitsStore, type ResolvedKitState } from '../../store/useResolvedKitsStore';
import type { EditorResourceTypeId } from '../../types/editorResource';
import type { Content } from '../../lib/paintCache';
import { queueThumbnail } from '../common/thumbnailQueue';
import { kitFilesContent } from '../screens/building/kitThumbnails';
import { cachedThumbnail, filesContent } from './thumbnailCache';
import { loadArchitectureScene } from '../screens/building/ArchitecturePreview';
import { drawLitExterior } from '../screens/building/bakeExterior';
import { cropPlant, plantScene, renderPlant } from '../screens/vegetation/plantRender';

export interface ThumbnailContent {
  editor: EditorStore;
  /** Building kits with their manifests loaded. */
  kits: Record<string, ResolvedKitState>;
}

/** How one resource is pictured. */
export interface ResourceThumbnail {
  /** Everything the picture shows, compared by identity: it is drawn again once one of these changes. */
  dependencies: readonly unknown[];
  /** The same as text and bytes, with the files it is drawn from: the picture on disk is found by it. */
  content: () => Promise<Content>;
  /** Draws at art resolution, one canvas pixel to an art pixel; showing it at a size is up to `ResourceThumbnail.tsx`. */
  draw: (canvas: HTMLCanvasElement, signal: AbortSignal) => void | Promise<void>;
}

/** Describes a resource's picture, or returns nothing while something it needs is missing or still loading. */
type ThumbnailSource = (id: string, content: ThumbnailContent) => ResourceThumbnail | undefined;

/** The one place that says how a resource type is pictured. A type left out shows its icon. */
const thumbnailSources: Partial<Record<EditorResourceTypeId, ThumbnailSource>> = {
  object: (id, { editor }) => {
    const object = editor.objects.find((entry) => entry.id === id);
    const tileset = object && editor.tilesets.get(object.tilesetId);
    const sprite = tileset && editor.loadedSprites.get(tileset.spriteSheet);
    if (!object?.tiles.length || !tileset || !sprite || !editor.project) return;
    const { tiles } = object;
    const { columns } = tileset;
    const { tileSize } = editor.project;
    return {
      dependencies: [tiles, columns, sprite, tileSize],
      content: async () => [JSON.stringify([tiles, columns, tileSize]), await filesContent(sprite, [tileset.spriteSheet])],
      draw: (canvas) => {
        const size = objectSize(tiles);
        canvas.width = size.width * tileSize;
        canvas.height = size.height * tileSize;
        const context = canvas.getContext('2d')!;
        for (const { tileIndex, x, y } of tiles)
          context.drawImage(sprite, (tileIndex % columns) * tileSize, Math.floor(tileIndex / columns) * tileSize,
            tileSize, tileSize, x * tileSize, y * tileSize, tileSize, tileSize);
      },
    };
  },

  plant: (id, { editor }) => {
    const plant = editor.plants.find((entry) => entry.id === id);
    if (!plant || !editor.project) return;
    const { tileSize } = editor.project;
    const light = projectGameLight(editor.project);
    const used = new Set(plant.nodes.map((node) => 'element' in node ? node.element : undefined));
    const elements = editor.plantElements.filter((element) => used.has(element.id));
    return {
      dependencies: [plant, light, tileSize, ...elements],
      content: async () => [JSON.stringify([plant, light, tileSize, elements]),
        ...await Promise.all(elements.map((element) => element.kind === 'mesh' ? filesContent(element, [element.path]) : ''))],
      draw: async (canvas) => {
        const { model, dispose } = await buildPlant(plant, elements);
        try {
          const frame = document.createElement('canvas');
          renderPlant(frame, plantScene(model, light, tileSize, plant.spriteSize), tileSize);
          const sheet = cropPlant(frame, tileSize, plant.spriteSize);
          canvas.width = sheet.width;
          canvas.height = sheet.height;
          canvas.getContext('2d')!.drawImage(sheet, 0, 0);
        } finally {
          dispose();
        }
      },
    };
  },

  building: (id, { editor, kits }) => {
    const building = editor.buildings.find((entry) => entry.id === id);
    const resolved = building && kits[building.kit];
    if (!building || resolved?.status !== 'ready' || !editor.project) return;
    const light = projectGameLight(editor.project);
    const appearance = editor.buildingKits.find((kit) => kit.id === building.kit)?.appearance;
    return {
      dependencies: [building, resolved.kit, appearance, light],
      content: async () => [JSON.stringify([building, resolved.kit, appearance, light]), await kitFilesContent(resolved.kit)],
      draw: async (canvas, signal) => {
        const kit = kitWithAppearance(resolved.kit, appearance);
        const scene = await loadArchitectureScene(kit, assembleArchitectureShell(building, kit), building,
          () => !signal.aborted);
        if (!scene) return;
        try {
          drawLitExterior(canvas, scene, building.massing, kit, light);
        } finally {
          scene.dispose();
        }
      },
    };
  },
};

export const describeThumbnail = (type: EditorResourceTypeId, id: string, content: ThumbnailContent) =>
  thumbnailSources[type]?.(id, content);

const pictures = new Map<string, { dependencies: readonly unknown[]; src: string }>();

/** The picture last shown for a resource, to stand in while the current one loads. */
export const lastThumbnail = (type: EditorResourceTypeId, id: string) => pictures.get(`${type}:${id}`)?.src;

/** The resource's picture as an image URL, drawn only if it changed since it was last drawn, in this session or before. */
export async function loadResourceThumbnail(type: EditorResourceTypeId, id: string, signal: AbortSignal) {
  const key = `${type}:${id}`;
  const thumbnail = describeThumbnail(type, id,
    { editor: useEditorStore.getState(), kits: useResolvedKitsStore.getState().kits });
  if (!thumbnail) return;
  const { dependencies } = thumbnail;
  const picture = pictures.get(key);
  if (picture?.dependencies.length === dependencies.length &&
      picture.dependencies.every((value, index) => value === dependencies[index])) return picture.src;
  const src = await cachedThumbnail(await thumbnail.content(), () => queueThumbnail(signal, async () => {
    const canvas = document.createElement('canvas');
    await thumbnail.draw(canvas, signal);
    return signal.aborted ? undefined : canvas.toDataURL();
  }));
  if (src && !signal.aborted) pictures.set(key, { dependencies, src });
  return src;
}
