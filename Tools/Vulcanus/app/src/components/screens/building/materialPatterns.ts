import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { loadKitImage } from '../../../lib/buildings/kitAssets';

/** Each library material's texture as a bitmap, in the order given; none for an empty or unknown ID. */
export function materialBitmaps(kit: ArchitectureKit, ids: (string | undefined)[]) {
  return Promise.all(ids.map(async (id) => {
    const asset = kit.materials.find((material) => material.id === id);
    return asset ? createImageBitmap(await loadKitImage(asset.file)) : undefined;
  }));
}

/** Sets the fill to the bitmap repeated at `scale` screen pixels per art pixel, or to `fallback` without one. */
export function fillWithMaterial(context: CanvasRenderingContext2D, bitmap: ImageBitmap | undefined, scale: number,
  fallback: string) {
  const pattern = bitmap && context.createPattern(bitmap, 'repeat');
  pattern?.setTransform(new DOMMatrix().scale(scale));
  context.fillStyle = pattern ?? fallback;
}
