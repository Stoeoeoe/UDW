import { create } from 'zustand';

interface ResourceInfoState {
  /** The project folder each resource lies in, by resource key such as `building:base:farmhouse`; '' is the project itself. */
  folders: Record<string, string>;
  /** The `tags` in each resource's file, by resource key. */
  tags: Record<string, string[]>;
  /** Folders made in Vulcanus, which stay while empty. */
  keptFolders: string[];
}

/** Where every resource lies and how it is tagged. `fileSystem` keeps it in step with the files. */
export const useResourceInfoStore = create<ResourceInfoState>(() => ({ folders: {}, tags: {}, keptFolders: [] }));

/** The folder of a resource, for creating another one beside it. */
export const resourceFolder = (type: string, id: string) => useResourceInfoStore.getState().folders[`${type}:${id}`] ?? '';
