import { ipcMain } from 'electron';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readKitManifest, writeKitManifest } from './kitManifest';

/** Where the Blender material library is written, in a folder Unity skips (its name ends with `~`). */
const MATERIAL_LIBRARY_FOLDER = 'materials/blender~';
const MATERIAL_LIBRARY_FILE = 'materials.blend';
const MATERIAL_LIBRARY_NAME = 'Vulcanus materials';

export type MaterialLibraryEntry = { id: string; name: string; category: string; png: Uint8Array };

/** The newest Blender installed in the usual Windows folder, otherwise `blender` from the path. */
async function findBlender() {
  if (process.platform === 'win32') {
    const root = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Blender Foundation');
    const versions = existsSync(root) ? await fs.readdir(root) : [];
    const newest = versions
      .map((folder) => path.join(root, folder, 'blender.exe'))
      .filter((exe) => existsSync(exe))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .at(-1);
    if (newest) return newest;
  }
  return 'blender';
}

function blenderScript(name: string) {
  const bundled = path.join(process.resourcesPath ?? '', 'blender', name);
  return existsSync(bundled) ? bundled : path.join(process.env.APP_ROOT!, 'resources', 'blender', name);
}

/**
 * Runs one of Vulcanus's Blender scripts in the background, in `blendFile` if given; a Python error fails the run with
 * Blender's output. The script may write its result to the request's `report` file, which is returned.
 */
async function runBlenderScript(script: string, request: object, blendFile?: string): Promise<unknown> {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'vulcanus-blender-'));
  try {
    const requestPath = path.join(folder, 'request.json');
    const reportPath = path.join(folder, 'report.json');
    await fs.writeFile(requestPath, JSON.stringify({ ...request, report: reportPath }));
    const blender = await findBlender();
    const args = ['-b', ...(blendFile ? [blendFile] : []), '--python-exit-code', '1', '--python', blenderScript(script),
      '--', requestPath];
    await new Promise<void>((resolve, reject) => {
      const child = spawn(blender, args, { windowsHide: true });
      let output = '';
      child.stdout.on('data', (chunk) => (output += chunk));
      child.stderr.on('data', (chunk) => (output += chunk));
      child.on('error', (error) =>
        reject(new Error(`Blender could not be started (${error.message}). Install Blender.`)));
      child.on('close', (code) => code === 0
        ? resolve()
        : reject(new Error(`Blender failed:\n${output.trim().split('\n').slice(-12).join('\n')}`)));
    });
    return existsSync(reportPath) ? JSON.parse(await fs.readFile(reportPath, 'utf8')) : undefined;
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}

/**
 * Writes the material library as a Blender asset library: one material asset per library material, its texture packed
 * in, in a catalog per category. The library folder is added to the user's Blender preferences.
 */
export async function buildMaterialLibrary(projectPath: string, pixelsPerTile: number, materials: MaterialLibraryEntry[]) {
  const directory = path.join(projectPath, MATERIAL_LIBRARY_FOLDER);
  await fs.mkdir(directory, { recursive: true });
  const textures = await fs.mkdtemp(path.join(os.tmpdir(), 'vulcanus-textures-'));
  try {
    const entries = await Promise.all(materials.map(async ({ id, name, category, png }, index) => {
      const image = path.join(textures, `${index}.png`);
      await fs.writeFile(image, png);
      return { id, name, category, image };
    }));
    await runBlenderScript('build_material_library.py', {
      directory, file: MATERIAL_LIBRARY_FILE, libraryName: MATERIAL_LIBRARY_NAME, pixelsPerTile, materials: entries,
    });
  } finally {
    await fs.rm(textures, { recursive: true, force: true });
  }
  return `${MATERIAL_LIBRARY_FOLDER}/${MATERIAL_LIBRARY_FILE}`;
}

type PieceReport = {
  pieces: { id: string; category: string; file: string; material?: string; texture?: string; bounds: number[][]; sizeTiles: number[];
    triangles: number; boxes?: { material: string; min: number[]; max: number[] }[] }[];
  profiles: { id: string; points: number[][] }[];
  problems: string[];
};

/**
 * Exports a kit manifest's pieces from its Blender file into GLBs beside the manifest, and writes their measurements
 * into its `geometry`, in the order they had, new pieces last, and its drawn cross-sections into `profiles`. Returns how
 * many pieces were exported.
 */
export async function exportKitPieces(projectPath: string, manifestPath: string) {
  const manifestFile = path.resolve(projectPath, manifestPath);
  const { manifest, newline } = await readKitManifest(manifestFile);
  if (!manifest.blend) throw new Error(`${manifestPath} names no Blender file to export pieces from.`);
  const root = path.dirname(manifestFile);
  const report = await runBlenderScript('export_pieces.py', { root, geometryFolder: 'geometry' },
    path.join(root, manifest.blend)) as PieceReport;
  if (report.problems.length) throw new Error(report.problems.join('\n'));
  const order = new Map(manifest.geometry.map(({ id }, index) => [id, index]));
  const position = (id: string) => order.get(id) ?? order.size;
  // How a piece stretches is written in Vulcanus, so it is kept; the rest is measured anew.
  const stretches = new Map(manifest.geometry.flatMap(({ id, stretch }) => (stretch ? [[id, stretch]] : [])));
  manifest.geometry = report.pieces.sort((a, b) => position(a.id) - position(b.id))
    .map((piece) => (stretches.has(piece.id) ? { ...piece, stretch: stretches.get(piece.id) } : piece));
  manifest.profiles = report.profiles;
  await writeKitManifest(manifestFile, manifest, newline);
  return report.pieces.length;
}

/** Opens a project file in Blender, as its own window that outlives Vulcanus. */
export async function openInBlender(projectPath: string, relativePath: string) {
  const file = path.resolve(projectPath, relativePath);
  if (!existsSync(file)) throw new Error(`${relativePath} does not exist.`);
  const blender = await findBlender();
  await new Promise<void>((resolve, reject) => {
    const child = spawn(blender, [file], { detached: true, stdio: 'ignore' });
    child.once('error', (error) => reject(new Error(`Blender could not be started (${error.message}). Install Blender.`)));
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

export function setupBlenderHandlers() {
  ipcMain.handle('blender:open', (_event, { projectPath, relativePath }: { projectPath: string; relativePath: string }) =>
    openInBlender(projectPath, relativePath));
  ipcMain.handle('blender:export-kit-pieces', (_event, { projectPath, manifestPath }: {
    projectPath: string; manifestPath: string;
  }) => exportKitPieces(projectPath, manifestPath));
  ipcMain.handle('blender:build-material-library', (_event, { projectPath, pixelsPerTile, materials }: {
    projectPath: string; pixelsPerTile: number; materials: MaterialLibraryEntry[];
  }) => buildMaterialLibrary(projectPath, pixelsPerTile, materials));
}
