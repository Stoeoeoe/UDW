import type { ArchitectureKit, ShellPiece } from '../../../lib/buildings/architectureKit';
import { assembleModuleExterior, moduleExteriorShape } from '../../../lib/buildings/exterior';
import type { KitAppearance } from '../../../lib/buildings/kitAppearance';
import { projectGameLight, type GameLight } from '../../../lib/gameLight';
import type { Building } from '../../../types/building';
import { useEditorStore } from '../../../store/useEditorStore';
import { loadArchitectureScene } from './ArchitecturePreview';
import { cachedThumbnail, filesContent } from '../../thumbnails/thumbnailCache';
import { drawLitExterior } from './bakeExterior';

// Kit reloads replace this key, invalidating pictures after an art or appearance edit.
const thumbnails = new WeakMap<ArchitectureKit, Map<string, string>>();
const thumbnailSize = 128;

/** The kit's art files as one short text. */
export const kitFilesContent = (kit: ArchitectureKit) => filesContent(kit, [
  ...kit.materials.map(({ file }) => file), ...kit.sprites.map(({ file }) => file),
  ...kit.geometry.flatMap(({ file, texture }) => (texture ? [file, texture] : [file])),
]);

export function renderKitPieceThumbnail(kit: ArchitectureKit, id: string, signal: AbortSignal) {
  return renderThumbnail(kit, `piece:${id}`, () => [{ id, position: [0, 0, 0] }], undefined, signal);
}

export function renderModuleThumbnail(kit: ArchitectureKit, module: KitAppearance['modules'][number], signal: AbortSignal) {
  return renderThumbnail(kit, `module:${module.id}`, () => assembleModuleExterior(module, kit),
    moduleExteriorShape(module), signal);
}

async function renderThumbnail(kit: ArchitectureKit, key: string, assemble: () => ShellPiece[],
  massing: Pick<NonNullable<Building['massing']>, 'blocks' | 'holes'> | undefined, signal: AbortSignal) {
  let images = thumbnails.get(kit);
  if (!images) {
    images = new Map();
    thumbnails.set(kit, images);
  }
  const cached = images.get(key);
  if (cached) return cached;

  const light = projectGameLight(useEditorStore.getState().project);
  const image = await cachedThumbnail([key, JSON.stringify([kit, light]), await kitFilesContent(kit)],
    () => drawThumbnail(kit, light, assemble(), massing, signal));
  if (image) images.set(key, image);
  return image;
}

async function drawThumbnail(kit: ArchitectureKit, light: GameLight, pieces: ShellPiece[],
  massing: Pick<NonNullable<Building['massing']>, 'blocks' | 'holes'> | undefined, signal: AbortSignal) {
  if (!pieces.length || signal.aborted) return;
  const scene = await loadArchitectureScene(kit, pieces, undefined, () => !signal.aborted);
  if (!scene) return;
  try {
    if (signal.aborted) return;
    const frame = document.createElement('canvas');
    drawLitExterior(frame, scene, massing, kit, light);
    const scale = Math.min(1, thumbnailSize / Math.max(frame.width, frame.height));
    const thumbnail = document.createElement('canvas');
    thumbnail.width = Math.max(1, Math.round(frame.width * scale));
    thumbnail.height = Math.max(1, Math.round(frame.height * scale));
    const context = thumbnail.getContext('2d')!;
    context.imageSmoothingEnabled = false;
    context.drawImage(frame, 0, 0, thumbnail.width, thumbnail.height);
    return thumbnail.toDataURL();
  } finally {
    scene.dispose();
  }
}
