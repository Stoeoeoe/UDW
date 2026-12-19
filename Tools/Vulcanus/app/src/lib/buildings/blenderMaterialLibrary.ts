import type { ArchitectureKit } from './architectureKit';
import type { BuildingMaterial } from './buildingMaterial';
import { loadKitImage } from './kitAssets';
import { fileSystem } from '../fileSystem';

/**
 * Builds the Blender asset library from the saved material library, at the kits' pixel density so a texture repeats in
 * Blender as it does on a building. Returns the project-relative path of the written .blend file.
 */
export async function buildBlenderMaterialLibrary(materials: BuildingMaterial[], kits: ArchitectureKit[]) {
  const densities = [...new Set(kits.map(({ pixelsPerTile }) => pixelsPerTile))];
  if (!densities.length) throw new Error('Load a kit first: the library takes its pixels per tile.');
  if (densities.length > 1)
    throw new Error(`The kits lay materials at different densities (${densities.join(', ')} pixels per tile).`);
  const entries = await Promise.all(materials.filter(({ texture }) => texture).map(async ({ id, name, category, texture }) => ({
    id, name, category, png: new Uint8Array(await (await loadKitImage(texture)).arrayBuffer()),
  })));
  return fileSystem.buildBlenderMaterialLibrary(densities[0], entries);
}
