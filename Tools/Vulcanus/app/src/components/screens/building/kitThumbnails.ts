import type { ArchitectureKit, ShellPiece } from '../../../lib/buildings/architectureKit';
import { assembleModuleExterior } from '../../../lib/buildings/exterior';
import type { KitAppearance } from '../../../lib/buildings/kitAppearance';
import { drawGameCamera, loadArchitectureScene } from './ArchitecturePreview';

// Kit reloads replace this key, invalidating pictures after an art or appearance edit.
const thumbnails = new WeakMap<ArchitectureKit, Map<string, string>>();
const thumbnailSize = 128;

export function renderKitPieceThumbnail(kit: ArchitectureKit, id: string, signal: AbortSignal) {
  return renderThumbnail(kit, `piece:${id}`, () => [{ id, position: [0, 0, 0] }], signal);
}

export function renderModuleThumbnail(kit: ArchitectureKit, module: KitAppearance['modules'][number], signal: AbortSignal) {
  return renderThumbnail(kit, `module:${module.id}`, () => assembleModuleExterior(module, kit), signal);
}

async function renderThumbnail(kit: ArchitectureKit, key: string, assemble: () => ShellPiece[], signal: AbortSignal) {
  let images = thumbnails.get(kit);
  if (!images) {
    images = new Map();
    thumbnails.set(kit, images);
  }
  const cached = images.get(key);
  if (cached) return cached;

  const pieces = assemble();
  if (!pieces.length || signal.aborted) return;
  const scene = await loadArchitectureScene(kit, pieces, undefined, () => !signal.aborted);
  if (!scene) return;
  try {
    if (signal.aborted) return;
    const frame = document.createElement('canvas');
    drawGameCamera(frame, scene, kit.pixelsPerTile);
    const scale = Math.min(1, thumbnailSize / Math.max(frame.width, frame.height));
    const thumbnail = document.createElement('canvas');
    thumbnail.width = Math.max(1, Math.round(frame.width * scale));
    thumbnail.height = Math.max(1, Math.round(frame.height * scale));
    const context = thumbnail.getContext('2d')!;
    context.imageSmoothingEnabled = false;
    context.drawImage(frame, 0, 0, thumbnail.width, thumbnail.height);
    const image = thumbnail.toDataURL();
    images.set(key, image);
    return image;
  } finally {
    scene.dispose();
  }
}
