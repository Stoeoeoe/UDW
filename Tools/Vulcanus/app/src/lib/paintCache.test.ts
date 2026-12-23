import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { digest, PAINT_SOURCES } from './paintCache';

// Modules the painting code imports that do not decide what is painted: loading, editor state and the building editor.
const BESIDE = /\/(store|types|config)\/|\/lib\/(fileSystem|paintCache)\.ts$|\/lib\/buildings\/(?!exteriorBake)|\/components\/(?!screens\/map\/bakeRock|screens\/building\/ArchitecturePreview)/;

/** The app's modules a module imports values from, itself included; types alone do not count. */
function importedBy(file: string, found = new Set<string>()): Set<string> {
  if (found.has(file) || BESIDE.test(file.replaceAll('\\', '/'))) return found;
  found.add(file);
  // Of the building preview, painting uses only `drawGeometry`.
  if (file.endsWith('ArchitecturePreview.tsx')) return found;
  for (const [, clause, from] of readFileSync(file, 'utf8').matchAll(/^import\s+([^;]*?)\s+from '(\.[^']+)'/gms)) {
    if (clause.startsWith('type ')) continue;
    const target = ['.ts', '.tsx'].map((end) => path.resolve(path.dirname(file), from + end)).find(existsSync);
    if (target) importedBy(target, found);
  }
  return found;
}

describe('paint cache', () => {
  it('knows all the code that paints ground and rock', () => {
    const known = new Set(Object.keys(PAINT_SOURCES).map((source) => path.resolve(__dirname, source)));
    const painting = [path.resolve(__dirname, 'mapGroundTexture.ts'), path.resolve(__dirname, '../components/screens/map/bakeRock.ts')]
      .flatMap((file) => [...importedBy(file)]);
    expect(painting.length).toBeGreaterThan(10);
    expect(painting.filter((file) => !known.has(file)).map((file) => path.relative(__dirname, file))).toEqual([]);
  });

  it('tells content apart, wherever its parts divide', async () => {
    const texts = await Promise.all([['ab', 'c'], ['a', 'bc'], ['abc'], ['ab', new Uint8Array([99])]].map(digest));
    expect(texts[0]).toBe(texts[3]);
    expect(new Set(texts).size).toBe(3);
  });
});
