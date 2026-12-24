export interface FolderNode {
  path: string;
  name: string;
  /** Resources in the folder and the folders below it. */
  count: number;
  children: FolderNode[];
}

export const joinFolder = (parent: string, name: string) => (parent ? `${parent}/${name}` : name);
export const parentFolder = (folder: string) => folder.slice(0, Math.max(0, folder.lastIndexOf('/')));
export const folderName = (folder: string) => folder.slice(folder.lastIndexOf('/') + 1);

/** The folders above `folder`, outermost first. */
export function parentFolders(folder: string): string[] {
  const parent = parentFolder(folder);
  return parent ? [...parentFolders(parent), parent] : [];
}

export const isInFolder = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

/** The project's folders that hold resources, however deep, and those made to be filled. */
export function folderTree(resourceFolders: string[], keptFolders: string[]): FolderNode {
  const root: FolderNode = { path: '', name: 'All content', count: 0, children: [] };
  const nodes = new Map([['', root]]);
  const nodeAt = (path: string): FolderNode => {
    const known = nodes.get(path);
    if (known) return known;
    const node: FolderNode = { path, name: folderName(path), count: 0, children: [] };
    nodes.set(path, node);
    nodeAt(parentFolder(path)).children.push(node);
    return node;
  };
  keptFolders.forEach(nodeAt);
  for (const folder of resourceFolders) {
    nodeAt(folder);
    for (const path of folder ? ['', ...parentFolders(folder), folder] : ['']) nodeAt(path).count += 1;
  }
  for (const node of nodes.values()) node.children.sort((a, b) => a.name.localeCompare(b.name));
  return root;
}

export const findFolder = (node: FolderNode, path: string): FolderNode | undefined =>
  node.path === path ? node : node.children.map((child) => findFolder(child, path)).find(Boolean);

/** Why a folder cannot have this name, if it cannot. */
export function folderNameProblem(name: string): string | undefined {
  if (!name.trim()) return 'A folder needs a name.';
  if (/[<>:"/\\|?*]/.test(name) || name.endsWith('.') || name.endsWith('~') || name.startsWith('.') || name.startsWith('@'))
    return `A folder cannot be called "${name}".`;
  if (name.toLowerCase() === 'baked') return 'Folders called "baked" hold files made for the game.';
}
