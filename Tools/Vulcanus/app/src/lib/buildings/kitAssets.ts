import { fileSystem } from '../fileSystem';
import type { BuildingKit } from '../../types/building';
import { isKitManifestPath, parseArchitectureKit } from './architectureKit';
import { appearanceSchema } from './kitAppearance';
import type { BuildingMaterial } from './buildingMaterial';
import { resolveSpriteAsset } from '../asepriteUtils';

export async function loadKit(kit: BuildingKit, materials: BuildingMaterial[]) {
  if (!isKitManifestPath(kit.source)) throw new Error('Choose a 3D kit manifest (.json).');
  if (kit.appearance !== undefined) appearanceSchema.parse(kit.appearance);
  const source = await fileSystem.loadAsset(kit.source);
  return parseArchitectureKit(kit.source, JSON.parse(await source.text()), materials);
}

/** A kit image as a PNG blob; Aseprite files are flattened from their first frame. */
export async function loadKitImage(path: string): Promise<Blob> {
  return (await resolveSpriteAsset(path, await fileSystem.loadAsset(path))).imageBlob;
}

/** The project-relative path of `selected`, or an error naming what to copy into the project first. */
function projectRelative(projectPath: string, selected: string, what: string) {
  const normalize = (path: string) => path.replace(/\\/g, '/');
  const root = `${normalize(projectPath).replace(/\/$/, '')}/`;
  const file = normalize(selected);
  if (!file.toLowerCase().startsWith(root.toLowerCase()))
    throw new Error(`Copy ${what} into the project before selecting it.`);
  return file.slice(root.length);
}

export async function chooseKitManifest(projectPath: string): Promise<string | null> {
  const selected = await fileSystem.selectAsset(true);
  if (!selected) return null;
  if (!isKitManifestPath(selected)) throw new Error('Choose a 3D kit manifest (.json).');
  return projectRelative(projectPath, selected, 'the manifest and its asset folders');
}

/** A PNG or Aseprite texture inside the project, as a project-relative path. */
export async function chooseMaterialTexture(projectPath: string): Promise<string | null> {
  const selected = await fileSystem.selectAsset();
  if (!selected) return null;
  if (!/\.(png|aseprite|ase)$/i.test(selected)) throw new Error('Choose a PNG or Aseprite texture.');
  return projectRelative(projectPath, selected, 'the texture');
}

export async function chooseProjectMesh(projectPath: string): Promise<string | null> {
  const selected = await fileSystem.selectAsset('glb');
  if (!selected) return null;
  const path = projectRelative(projectPath, selected, 'the mesh');
  if (!/^assets\/.*\.glb$/i.test(path)) throw new Error('Choose a GLB inside the project’s assets folder.');
  return path;
}
