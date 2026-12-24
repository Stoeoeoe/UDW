import { fileSystem } from '../../lib/fileSystem';
import { digest, readPaint, writePaint, type Content } from '../../lib/paintCache';

/** The source of the code that draws thumbnails, so a change to it draws them again. */
const drawingSources = () => import.meta.glob<string>([
  './resourceThumbnails.ts', '../screens/building/kitThumbnails.ts', '../screens/building/ArchitecturePreview.tsx',
  '../screens/building/bakeExterior.ts', '../screens/vegetation/plantRender.ts',
  '../../lib/buildings/*.ts', '../../lib/plant*.ts', '../../lib/objects.ts', '../../lib/gameLight.ts', '!../../lib/**/*.test.ts',
], { query: '?raw', import: 'default' });

let code: Promise<string> | undefined;
const fileContents = new WeakMap<object, Promise<string>>();

/** The project files behind `owner` as one short text, read once per `owner`: loading them again makes a new one. */
export function filesContent(owner: object, paths: string[]): Promise<string> {
  let content = fileContents.get(owner);
  if (!content) {
    content = Promise.all(paths.map(async (path) => new Uint8Array(await (await fileSystem.loadAsset(path)).arrayBuffer()))).then(digest);
    fileContents.set(owner, content);
  }
  return content;
}

/** The picture made from `content`, kept on disk between sessions; it is drawn only the first time. */
export async function cachedThumbnail(content: Content, draw: () => Promise<string | undefined>): Promise<string | undefined> {
  code ??= Promise.all(Object.values(drawingSources()).map((load) => load())).then(digest);
  const key = `thumbnail:${await digest([await code, ...content])}`;
  const kept = await readPaint<string>(key);
  if (kept) return kept;
  const drawn = await draw();
  if (drawn) await writePaint(key, drawn, drawn.length);
  return drawn;
}
