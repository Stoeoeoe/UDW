import { ipcMain } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { authoredRoofProfileSchema, detailSpriteSchema, type DetailSprite, type RoofProfile } from '../src/lib/buildings/kitManifestEntries';

/** A span along one axis, in art pixels, from low to high. */
type Span = [number, number];
export type PieceStretch = { x?: Span; y?: Span; repeat?: boolean };
export type KitManifestFile = {
  blend?: string;
  geometry: { id: string; boxes?: unknown[]; stretch?: PieceStretch }[];
  profiles?: unknown[];
  sprites?: DetailSprite[];
  profileOverrides?: RoofProfile[];
};

/** A kit manifest as written on disk, with the line ending to write it back in. */
export async function readKitManifest(file: string) {
  const text = await fs.readFile(file, 'utf8');
  return { manifest: JSON.parse(text) as KitManifestFile, newline: text.includes('\r\n') ? '\r\n' : '\n' };
}

/** Writes a kit manifest whole, so the kits watching it never read it half written. */
export async function writeKitManifest(file: string, manifest: KitManifestFile, newline: string) {
  await fs.writeFile(file, JSON.stringify(manifest, null, 2).replace(/\n/g, newline) + newline);
}

const isSpan = (span: unknown): span is Span => Array.isArray(span) && span.length === 2 &&
  span.every((value) => Number.isFinite(value)) && span[0] < span[1];

/**
 * Sets how a boxed piece of a kit manifest stretches, or that it does not, and writes the manifest. Every kit laid
 * from the manifest stretches the piece so.
 */
export async function setPieceStretch(projectPath: string, manifestPath: string, pieceId: string, stretch: PieceStretch) {
  const file = path.resolve(projectPath, manifestPath);
  const { repeat, ...axes } = stretch;
  const spans = Object.entries(axes).filter(([, span]) => span !== undefined);
  if (spans.some(([axis, span]) => !['x', 'y'].includes(axis) || !isSpan(span)))
    throw new Error('A stretch span runs from low to high, across (x) or up (y).');
  if (repeat && !stretch.x) throw new Error('Only a span across can repeat.');
  await updateKitManifest(file, (manifest) => {
    const piece = manifest.geometry.find(({ id }) => id === pieceId);
    if (!piece?.boxes) throw new Error(`${manifestPath} has no piece ${pieceId} made of boxes.`);
    if (spans.length) piece.stretch = { ...Object.fromEntries(spans), ...(repeat ? { repeat } : {}) };
    else delete piece.stretch;
  });
}

const writes = new Map<string, Promise<void>>();

/** Applies the change to the latest file, including edits made while Blender was exporting. */
export async function updateKitManifest(file: string, change: (manifest: KitManifestFile) => void) {
  const previous = writes.get(file);
  const next = (previous ?? Promise.resolve()).catch(() => {}).then(async () => {
    const { manifest, newline } = await readKitManifest(file);
    change(manifest);
    await writeKitManifest(file, manifest, newline);
  });
  writes.set(file, next);
  try {
    await next;
  } finally {
    if (writes.get(file) === next) writes.delete(file);
  }
}

export async function setKitManifestEntry(
  projectPath: string, manifestPath: string, section: 'sprites' | 'profileOverrides',
  id: string, entry: unknown, isNew: boolean,
) {
  const file = path.resolve(projectPath, manifestPath);
  const relative = path.relative(projectPath, file);
  if (relative.startsWith('..') || path.isAbsolute(relative) || path.extname(file) !== '.json')
    throw new Error('Choose a kit manifest inside the project.');

  function replace<T extends { id: string }>(entries: T[], value: T | null) {
    if (value && value.id !== id) throw new Error('The entry ID cannot change.');
    const index = entries.findIndex((item) => item.id === id);
    if (index >= 0 && isNew) throw new Error(`${id} already exists.`);
    if (index === -1) return value ? [...entries, value] : entries;
    return value ? entries.map((item, i) => i === index ? value : item) : entries.filter((_, i) => i !== index);
  }

  if (section === 'sprites') {
    const sprite = entry === null ? null : detailSpriteSchema.parse(entry);
    if (sprite) {
      if (sprite.pixels.some((value) => !Number.isInteger(value) || value <= 0) ||
          sprite.sizeTiles.some((value) => value <= 0))
        throw new Error('Sprite dimensions must be positive, with whole image pixels.');
      if (!(await fs.stat(path.join(path.dirname(file), sprite.file))).isFile())
        throw new Error('Choose a sprite image beside the kit manifest.');
    }
    await updateKitManifest(file, (manifest) => {
      manifest.sprites = replace(manifest.sprites ?? [], sprite);
    });
  } else if (section === 'profileOverrides') {
    const profile = entry === null ? null : authoredRoofProfileSchema.parse(entry);
    await updateKitManifest(file, (manifest) => {
      manifest.profileOverrides = replace(manifest.profileOverrides ?? [], profile);
    });
  } else {
    throw new Error('Unknown kit manifest section.');
  }
}

export function setupKitManifestHandlers() {
  ipcMain.handle('kit:set-piece-stretch', (_event, { projectPath, manifestPath, pieceId, stretch }: {
    projectPath: string; manifestPath: string; pieceId: string; stretch: PieceStretch;
  }) => setPieceStretch(projectPath, manifestPath, pieceId, stretch));
  ipcMain.handle('kit:set-manifest-entry', (_event, { projectPath, manifestPath, section, id, entry, isNew }) =>
    setKitManifestEntry(projectPath, manifestPath, section, id, entry, isNew));
}
