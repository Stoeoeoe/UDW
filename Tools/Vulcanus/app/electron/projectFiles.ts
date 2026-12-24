import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

/** Folders that hold no authored resources: bakes for the game, and what Unity skips (`name~` and `.name`). */
const isSkippedFolder = (name: string) => name === 'baked' || name.endsWith('~') || name.startsWith('.');

/** Marks a folder as made in Vulcanus, so it stays while empty. */
export const FOLDER_FILE = '.folder.json';

/** The project's files ending in `extension`, in any folder, as sorted project-relative paths. */
export async function findProjectFiles(projectPath: string, extension: string): Promise<string[]> {
  const found: string[] = [];
  const search = async (folder: string) => {
    const entries = await fs.readdir(path.join(projectPath, folder), { withFileTypes: true });
    await Promise.all(entries.map(async (entry) => {
      const relative = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!isSkippedFolder(entry.name)) await search(relative);
      } else if (entry.name.endsWith(extension)) found.push(relative);
    }));
  };
  await search('');
  return found.sort();
}

/** The JSON documents ending in `extension`, wherever they lie in the project. */
export async function readProjectDocuments(projectPath: string, extension: string) {
  const paths = await findProjectFiles(projectPath, extension);
  return Promise.all(paths.map(async (relative) => {
    const text = await fs.readFile(path.join(projectPath, relative), 'utf-8');
    try {
      return { path: relative, data: JSON.parse(text) as unknown };
    } catch (error) {
      throw new Error(`${relative} is not valid JSON: ${(error as Error).message}`);
    }
  }));
}

/** Project-relative paths of a file or folder before and after a move. */
export interface FileMove {
  from: string;
  to: string;
  /** Skipped if the file does not exist. */
  optional?: boolean;
}

/** The endings of files that hold a JSON document. */
const DOCUMENT_EXTENSIONS = ['.json', '.vmap', '.vts', '.vitm'];

/** Points the relative `$schema` of a moved document, or of those in a moved folder, at the same schema as before. */
async function repointSchemas(source: string, target: string) {
  const files = (await fs.stat(target)).isDirectory()
    ? (await Promise.all(DOCUMENT_EXTENSIONS.map((extension) => findProjectFiles(target, extension)))).flat()
      .map((file) => [path.join(source, file), path.join(target, file)])
    : DOCUMENT_EXTENSIONS.some((extension) => target.endsWith(extension)) ? [[source, target]] : [];
  await Promise.all(files.map(async ([from, to]) => {
    if (path.dirname(from) === path.dirname(to)) return;
    const text = await fs.readFile(to, 'utf-8');
    const moved = text.replace(/^(\s*(?:\{\s*)?"\$schema"\s*:\s*")(\.[^"]*)"/m, (_match, start: string, schema: string) => {
      const absolute = path.resolve(path.dirname(from), schema);
      return `${start}${path.relative(path.dirname(to), absolute).replace(/\\/g, '/')}"`;
    });
    if (moved !== text) await fs.writeFile(to, moved);
  }));
}

/**
 * Moves files and folders within the project, each with its Unity `.meta` file so the game keeps its references.
 * Nothing is overwritten, and if one move fails the ones before it are taken back.
 */
export async function moveProjectFiles(projectPath: string, moves: FileMove[]): Promise<void> {
  const root = path.resolve(projectPath);
  const resolve = (relative: string) => {
    const absolute = path.resolve(root, relative);
    if (!absolute.startsWith(root + path.sep)) throw new Error(`${relative} lies outside the project.`);
    return absolute;
  };
  const renames = moves.flatMap(({ from, to, optional }) => {
    const [source, target] = [resolve(from), resolve(to)];
    if (!existsSync(source)) {
      if (optional) return [];
      throw new Error(`${from} does not exist.`);
    }
    return [[source, target], ...(existsSync(`${source}.meta`) ? [[`${source}.meta`, `${target}.meta`]] : [])];
  });
  const targets = new Set<string>();
  for (const [source, target] of renames) {
    // Windows treats names that differ only in case as one file, so renaming the case of a file finds itself.
    const sameFile = source.toLowerCase() === target.toLowerCase();
    if (targets.has(target.toLowerCase()) || (existsSync(target) && !sameFile))
      throw new Error(`${path.relative(root, target).replace(/\\/g, '/')} already exists.`);
    targets.add(target.toLowerCase());
  }
  const done: string[][] = [];
  try {
    for (const [source, target] of renames) {
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.rename(source, target);
      done.push([source, target]);
    }
  } catch (error) {
    for (const [source, target] of done.reverse()) await fs.rename(target, source);
    throw error;
  }
  for (const [source, target] of renames) if (!target.endsWith('.meta')) await repointSchemas(source, target);
}

/** Removes a folder that holds nothing but its own folder file and Unity's `.meta` files. */
export async function removeProjectFolder(projectPath: string, folder: string): Promise<void> {
  const root = path.resolve(projectPath);
  const absolute = path.resolve(root, folder);
  if (!absolute.startsWith(root + path.sep)) throw new Error(`${folder} lies outside the project.`);
  const entries = await fs.readdir(absolute, { withFileTypes: true });
  const content = entries.filter((entry) => entry.isDirectory() || !(entry.name === FOLDER_FILE || entry.name.endsWith('.meta')));
  if (content.length) throw new Error(`${folder} still holds ${content.map(({ name }) => name).slice(0, 3).join(', ')}.`);
  await fs.rm(absolute, { recursive: true });
  await fs.rm(`${absolute}.meta`, { force: true });
}
