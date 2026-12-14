import { ipcMain } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';

/** A span along one axis, in art pixels, from low to high. */
type Span = [number, number];
export type PieceStretch = { x?: Span; y?: Span; repeat?: boolean };
export type KitManifestFile = {
  blend?: string;
  geometry: { id: string; boxes?: unknown[]; stretch?: PieceStretch }[];
  profiles?: unknown[];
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
  const { manifest, newline } = await readKitManifest(file);
  const piece = manifest.geometry.find(({ id }) => id === pieceId);
  if (!piece?.boxes) throw new Error(`${manifestPath} has no piece ${pieceId} made of boxes.`);
  const { repeat, ...axes } = stretch;
  const spans = Object.entries(axes).filter(([, span]) => span !== undefined);
  if (spans.some(([axis, span]) => !['x', 'y'].includes(axis) || !isSpan(span)))
    throw new Error('A stretch span runs from low to high, across (x) or up (y).');
  if (repeat && !stretch.x) throw new Error('Only a span across can repeat.');
  if (spans.length) piece.stretch = { ...Object.fromEntries(spans), ...(repeat ? { repeat } : {}) };
  else delete piece.stretch;
  await writeKitManifest(file, manifest, newline);
}

export function setupKitManifestHandlers() {
  ipcMain.handle('kit:set-piece-stretch', (_event, { projectPath, manifestPath, pieceId, stretch }: {
    projectPath: string; manifestPath: string; pieceId: string; stretch: PieceStretch;
  }) => setPieceStretch(projectPath, manifestPath, pieceId, stretch));
}
