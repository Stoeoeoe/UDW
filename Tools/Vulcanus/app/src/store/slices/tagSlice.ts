import { castDraft } from 'immer';
import type { EditorSliceCreator } from '../editorSliceCreator';
import { ProjectTag } from '../../types/schema';
import { persistProject } from '../storeHelpers';

export interface TagSlice {
  /** The project's predefined tags, offered wherever buildings and rooms take tags. */
  tagDefinitions: ProjectTag[];

  addTagDefinition: (tag: ProjectTag) => Promise<void>;
  updateTagDefinition: (id: string, updates: Partial<Omit<ProjectTag, 'id'>>) => Promise<void>;
  deleteTagDefinition: (id: string) => Promise<void>;
}

export const createTagSlice: EditorSliceCreator<TagSlice> = (set, get) => {
  const persist = async () => {
    const project = get().project;
    if (!project) return;
    const projectToSave = { ...project, tags: get().tagDefinitions };
    await persistProject(projectToSave);
    set((state) => {
      state.project = castDraft(projectToSave);
    });
  };

  return {
    tagDefinitions: [],

    addTagDefinition: async (tag) => {
      if (get().tagDefinitions.some((entry) => entry.id === tag.id)) {
        throw new Error(`Tag "${tag.id}" already exists.`);
      }
      set((state) => {
        state.tagDefinitions.push(tag);
      });
      await persist();
    },

    updateTagDefinition: async (id, updates) => {
      set((state) => {
        const tag = state.tagDefinitions.find((entry) => entry.id === id);
        if (tag) Object.assign(tag, updates);
      });
      await persist();
    },

    deleteTagDefinition: async (id) => {
      set((state) => {
        state.tagDefinitions = state.tagDefinitions.filter((entry) => entry.id !== id);
      });
      await persist();
    },
  };
};
