import { fileSystem } from '../fileSystem';
import type { BuildingKit } from '../../types/building';
import { isKitManifestPath, parseArchitectureKit } from './architectureKit';
import { appearanceSchema } from './kitAppearance';

export async function loadKit(kit: BuildingKit) {
  if (!isKitManifestPath(kit.source)) throw new Error('Choose a 3D kit manifest (.json).');
  if (kit.appearance !== undefined) appearanceSchema.parse(kit.appearance);
  const source = await fileSystem.loadAsset(kit.source);
  return parseArchitectureKit(kit.source, JSON.parse(await source.text()));
}

export async function chooseKitManifest(projectPath: string): Promise<string | null> {
  const selected = await fileSystem.selectAsset(true);
  if (!selected) return null;
  const normalize = (path: string) => path.replace(/\\/g, '/');
  const root = `${normalize(projectPath).replace(/\/$/, '')}/`;
  const file = normalize(selected);
  if (!isKitManifestPath(file)) throw new Error('Choose a 3D kit manifest (.json).');
  if (!file.toLowerCase().startsWith(root.toLowerCase()))
    throw new Error(
      'Copy the manifest and its asset folders into the project before selecting it.',
    );
  return file.slice(root.length);
}
