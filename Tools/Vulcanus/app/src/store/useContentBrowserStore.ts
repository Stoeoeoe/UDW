import { create } from 'zustand';
import type { EditorResourceTypeId } from '../types/editorResource';
import { isInFolder, parentFolders } from '../lib/contentFolders';
import { folderKey, folderOf, folderOfKey, type FileMove } from '../lib/projectContent';

/** Lists beside the folders: what the user starred, and what they opened last. */
export const FAVORITES = '@favorites';
export const RECENT = '@recent';

/** A change made in the browser, which its Ctrl+Z takes back. */
export interface ContentOperation {
  /** Returns the files and folders it moved, if any. */
  redo: () => Promise<FileMove[] | void>;
  undo: () => Promise<FileMove[] | void>;
}

/** Keeps showing a folder after it was moved or renamed. */
function followMoves(moves: FileMove[], { folder, expanded, selection }: ContentBrowserState) {
  const follow = (path: string) => {
    const move = moves.find(({ from }) => isInFolder(path, from));
    return move ? move.to + path.slice(move.from.length) : path;
  };
  return {
    folder: follow(folder),
    expanded: expanded.map(follow),
    selection: selection.map((key) => {
      const path = folderOfKey(key);
      return path === undefined ? key : folderKey(follow(path));
    }),
  };
}

interface ContentBrowserState {
  open: boolean;
  /** The shown folder, '' for the whole project, or `FAVORITES` or `RECENT`. */
  folder: string;
  expanded: string[];
  /** While there is a search or a filter, matches from every folder are shown instead of the folder. */
  query: string;
  types: EditorResourceTypeId[];
  tags: string[];
  /** Resource keys, and folders as `folder:<path>`. */
  selection: string[];
  /** The item to scroll to once it is shown. */
  revealed: string | null;
  past: ContentOperation[];
  future: ContentOperation[];
  setOpen: (open: boolean) => void;
  openFolder: (folder: string) => void;
  toggleExpanded: (folder: string) => void;
  search: (change: Partial<Pick<ContentBrowserState, 'query' | 'types' | 'tags'>>) => void;
  select: (selection: string[]) => void;
  /** Shows a resource in its folder. */
  reveal: (key: string) => void;
  run: (operation: ContentOperation) => Promise<void>;
  history: (direction: 'undo' | 'redo') => Promise<void>;
  reset: () => void;
}

const STORAGE_KEY = 'vulcanus.contentBrowser';
const HISTORY_LIMIT = 50;

function restored(): Pick<ContentBrowserState, 'open' | 'folder' | 'expanded'> {
  try {
    return { open: true, folder: '', expanded: [], ...JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') };
  } catch {
    return { open: true, folder: '', expanded: [] };
  }
}

const noSearch = { query: '', types: [], tags: [] };

export const useContentBrowserStore = create<ContentBrowserState>((set, get) => ({
  ...restored(),
  ...noSearch,
  selection: [],
  revealed: null,
  past: [],
  future: [],
  setOpen: (open) => set({ open }),
  openFolder: (folder) => set(({ expanded }) => ({
    ...noSearch, folder, selection: [], expanded: [...new Set([...expanded, ...parentFolders(folder)])],
  })),
  toggleExpanded: (folder) => set(({ expanded }) => ({
    expanded: expanded.includes(folder) ? expanded.filter((entry) => entry !== folder) : [...expanded, folder],
  })),
  search: (change) => set({ ...change, selection: [] }),
  select: (selection) => set({ selection }),
  reveal: (key) => {
    get().openFolder(folderOf(key));
    set({ open: true, selection: [key], revealed: key });
  },
  run: async (operation) => {
    const moves = (await operation.redo()) || [];
    set((state) => ({ ...followMoves(moves, state), past: [...state.past, operation].slice(-HISTORY_LIMIT), future: [] }));
  },
  history: async (direction) => {
    const operation = get()[direction === 'undo' ? 'past' : 'future'].at(-1);
    if (!operation) return;
    const moves = (await operation[direction]()) || [];
    set((state) => ({
      ...followMoves(moves, state),
      ...(direction === 'undo'
        ? { past: state.past.slice(0, -1), future: [...state.future, operation] }
        : { past: [...state.past, operation], future: state.future.slice(0, -1) }),
    }));
  },
  reset: () => set({ ...noSearch, selection: [], revealed: null, past: [], future: [] }),
}));

useContentBrowserStore.subscribe(({ open, folder, expanded }, before) => {
  if (open === before.open && folder === before.folder && expanded === before.expanded) return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ open, folder, expanded }));
});
