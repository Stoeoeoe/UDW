/**
 * Finished ground and rock kept on disk between sessions, in the app's own data folder (IndexedDB), as painting them
 * takes seconds. An entry's key comes from everything it was painted from, the code that paints it included, so it is
 * never out of date (thumbnails are kept here the same way): whatever changes gets another key, and what has not been used for longest goes when space runs out.
 */
const DATABASE = 'finished-paint';
/** How many bytes the cache holds at most. */
const CAPACITY = 512 * 1024 * 1024;

type Bytes = Uint8Array | Uint8ClampedArray | Float32Array | Float64Array;
/** What an entry is made from, in a fixed order. */
export type Content = readonly (string | Bytes)[];

interface Use {
  key: string;
  bytes: number;
  used: number;
}

/** A text that differs whenever the content does. */
export async function digest(content: Content): Promise<string> {
  const encoder = new TextEncoder();
  const parts = content.map((part) => typeof part === 'string' ? encoder.encode(part) : new Uint8Array(part.buffer, part.byteOffset, part.byteLength));
  // The lengths first, so that content cannot shift from one part into the next.
  const lengths = encoder.encode(`${parts.map(({ length }) => length).join()};`);
  const all = new Uint8Array(parts.reduce((sum, { length }) => sum + length, lengths.length));
  let at = 0;
  for (const part of [lengths, ...parts]) {
    all.set(part, at);
    at += part.length;
  }
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', all));
  return [...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The source of the code that paints ground and rock; `paintCache.test.ts` checks that none is missing. Asked for only
 * when a key is made: the bundles the MCP server builds with esbuild import `digest` and know no glob.
 */
export const paintSources = () => import.meta.glob<string>([
  './rock*.ts', './ground*.ts', './standingRocks.ts', './mapGameMesh.ts', './mapGroundTexture.ts', './cliffLine.ts', './reliefCells.ts', './mapElevation.ts',
  './islandRelief.ts', './islandGeography.ts', './gridPathSearch.ts', './algorithms.ts', './gameLight.ts', './waterMask.ts', './waterMaskCache.ts', './waterColors.ts', './buildings/exteriorBake.ts', './buildings/drawGeometry.ts',
  '../components/screens/map/bakeRock.ts',
  '!./*.test.ts', '!./*.fixture.ts',
], { query: '?raw', import: 'default' });

let code: Promise<string> | undefined;

/** The key of an entry made from `content` by today's painting code. */
export async function paintKey(content: Content): Promise<string> {
  code ??= Promise.all(Object.values(paintSources()).map((load) => load())).then(digest);
  return digest([await code, ...content]);
}

let database: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  return database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('entries');
      request.result.createObjectStore('uses', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

const result = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const finished = (transaction: IDBTransaction) => new Promise<void>((resolve, reject) => {
  transaction.oncomplete = () => resolve();
  transaction.onabort = () => reject(transaction.error);
});

export async function readPaint<T>(key: string): Promise<T | undefined> {
  const transaction = (await openDatabase()).transaction(['entries', 'uses'], 'readwrite');
  const entry = await result<T | undefined>(transaction.objectStore('entries').get(key));
  if (entry === undefined) return undefined;
  const uses = transaction.objectStore('uses');
  const use = await result<Use>(uses.get(key));
  uses.put({ ...use, used: Date.now() });
  return entry;
}

/** Keeps an entry of about `bytes` in place of `replaced`, and lets go of the ones not used for longest when that is too much. */
export async function writePaint(key: string, entry: unknown, bytes: number, replaced?: string): Promise<void> {
  const transaction = (await openDatabase()).transaction(['entries', 'uses'], 'readwrite');
  const [entries, uses] = [transaction.objectStore('entries'), transaction.objectStore('uses')];
  if (replaced) {
    entries.delete(replaced);
    uses.delete(replaced);
  }
  entries.put(entry, key);
  uses.put({ key, bytes, used: Date.now() } satisfies Use);
  const all = await result<Use[]>(uses.getAll());
  let total = all.reduce((sum, use) => sum + use.bytes, 0);
  for (const use of all.sort((a, b) => a.used - b.used)) {
    if (total <= CAPACITY) break;
    if (use.key === key) continue;
    entries.delete(use.key);
    uses.delete(use.key);
    total -= use.bytes;
  }
  await finished(transaction);
}
