import { useEditorStore } from '../store/useEditorStore';
import { useResourceInfoStore } from '../store/useResourceInfoStore';
import { useMusicStore } from '../store/useMusicStore';
import { useTerrainStore } from '../store/useTerrainStore';
import type { EditorResourceTypeId } from '../types/editorResource';
import { isInFolder, folderName, joinFolder, parentFolder } from './contentFolders';
import { editorResourceTypes, getEditorResourceType } from './editorResourceTypes';
import { fileSystem } from './fileSystem';
import type { ResourceDocumentKind } from './resourceRegistry';

export const folderKey = (path: string) => `folder:${path}`;
export const folderOfKey = (key: string) => (key.startsWith('folder:') ? key.slice('folder:'.length) : undefined);

export function splitResourceKey(key: string) {
  const colon = key.indexOf(':');
  return { type: key.slice(0, colon) as EditorResourceTypeId, id: key.slice(colon + 1) };
}

/** Terrain and music name their files themselves, so those cannot be moved or tagged. */
export const hasOwnFile = (type: EditorResourceTypeId) => Boolean(editorResourceTypes[type].documentDefinition);

/** The project folder a resource lies in. */
export function folderOf(key: string): string {
  const { type, id } = splitResourceKey(key);
  if (type === 'terrain') return parentFolder(useTerrainStore.getState().sourcePath(id));
  if (type === 'music') return parentFolder(useMusicStore.getState().cues.find((cue) => cue.id === id)?.folder ?? '');
  return useResourceInfoStore.getState().folders[key] ?? '';
}

/** Tags are lower case and without spaces, so the same word typed twice is the same tag. */
export const normalizeTag = (tag: string) => tag.trim().toLowerCase().replace(/\s+/g, '-');

export function tagsOf(key: string): string[] {
  const { type, id } = splitResourceKey(key);
  const editor = useEditorStore.getState();
  switch (type) {
    case 'object':
      return editor.objects.find((entry) => entry.id === id)?.tags ?? [];
    case 'building':
      return editor.buildings.find((entry) => entry.id === id)?.tags ?? [];
    case 'dialogue':
      return editor.dialogues.get(id)?.tags ?? [];
    case 'island-element':
    case 'island-specification': {
      const concepts = type === 'island-element' ? editor.islandElements : editor.islandSpecifications;
      const draft = editor.islandConceptDrafts[key] as { tags?: string[] } | undefined;
      return (draft ?? concepts.find((entry) => entry.id === id))?.tags ?? [];
    }
    default:
      return useResourceInfoStore.getState().tags[key] ?? [];
  }
}

/** Tags a resource: an edit to save where its own editor shows the tags, otherwise written at once. */
export async function setTags(key: string, tags: string[]): Promise<void> {
  const { type, id } = splitResourceKey(key);
  const editor = useEditorStore.getState();
  switch (type) {
    case 'object':
      return editor.updateObject(id, { tags });
    case 'building':
      return editor.updateBuilding(id, { tags });
    case 'dialogue':
      editor.editDialogue(id, (dialogue) => ({ ...dialogue, tags }));
      return;
    case 'island-element':
    case 'island-specification': {
      const concepts = type === 'island-element' ? editor.islandElements : editor.islandSpecifications;
      const current = editor.islandConceptDrafts[key] ?? concepts.find((entry) => entry.id === id);
      return editor.updateIslandConceptDraft(type, id, { ...current, tags });
    }
    default:
      if (!hasOwnFile(type)) throw new Error(`${getEditorResourceType(type).collectionLabel} cannot be tagged yet.`);
      return fileSystem.setTags(type as ResourceDocumentKind, id, tags);
  }
}

/** Adds and removes tags on many resources; returns how to redo and undo it. */
export function tagChange(keys: string[], added: string[], removed: string[]) {
  const changes = keys.map((key) => {
    const before = tagsOf(key);
    return { key, before, after: [...new Set([...before.filter((tag) => !removed.includes(tag)), ...added])] };
  });
  return {
    redo: async () => { for (const { key, after } of changes) await setTags(key, after); },
    undo: async () => { for (const { key, before } of changes) await setTags(key, before); },
  };
}

export type FileMove = { from: string; to: string; optional?: boolean };

async function moveFiles(moves: FileMove[]) {
  await fileSystem.moveFiles(moves);
  return moves;
}

const move = (moves: FileMove[]) => ({
  redo: () => moveFiles(moves),
  undo: () => moveFiles(moves.map(({ from, to, optional }) => ({ from: to, to: from, optional }))),
});

/** Moves resources and folders into `folder`; returns how to redo and undo it, or nothing if all are there already. */
export function moveInto(keys: string[], folder: string) {
  const folders = keys.map(folderOfKey).filter((path): path is string => path !== undefined);
  // What lies in a moved folder comes along with it.
  const resources = keys.filter((key) => folderOfKey(key) === undefined && !folders.some((path) => isInFolder(folderOf(key), path)));
  for (const path of folders)
    if (isInFolder(folder, path)) throw new Error(`${folderName(path)} cannot be moved into itself.`);
  const fixed = resources.map(splitResourceKey).find(({ type }) => !hasOwnFile(type));
  if (fixed) throw new Error(`${getEditorResourceType(fixed.type).collectionLabel} cannot be moved yet.`);
  const moves = [
    ...folders.map((path) => ({ from: path, to: joinFolder(folder, folderName(path)) })).filter(({ from, to }) => from !== to),
    ...fileSystem.resourceMoves(resources.map(splitResourceKey)
      .map(({ type, id }) => ({ kind: type as ResourceDocumentKind, id })), folder),
  ];
  if (!moves.length) return;
  const left = new Set(keys.map((key) => folderOfKey(key) !== undefined ? parentFolder(folderOfKey(key)!) : folderOf(key)));
  const { redo, undo } = move(moves);
  return {
    undo,
    // A folder stays when its last content is moved out, until the user deletes it.
    redo: async () => {
      const moved = await redo();
      const { folders: places, keptFolders } = useResourceInfoStore.getState();
      const used = [...Object.values(places), ...keptFolders];
      for (const path of left) if (path && !used.some((place) => isInFolder(place, path))) await fileSystem.createFolder(path);
      return moved;
    },
  };
}

export const renameFolder = (path: string, name: string) => move([{ from: path, to: joinFolder(parentFolder(path), name) }]);
