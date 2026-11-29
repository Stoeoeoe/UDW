import type { StateCreator } from 'zustand';
import { prettifyError, ZodError } from 'zod';
import { fileSystem } from '../../lib/fileSystem';
import type { IslandElementDefinition, IslandSpecification } from '../../lib/islandPlanningModel';
import {
  normalizeResourceDocument,
  resourceFileKey,
  resourceRegistry,
  type ResourceDocuments,
} from '../../lib/resourceRegistry';
import { useSaveStore } from '../../lib/saveManager';
import type { EditorStore } from '../useEditorStore';

export type IslandConceptKind = 'island-element' | 'island-specification';
type IslandConcept = ResourceDocuments[IslandConceptKind];
type Draft = Record<string, unknown>;

export interface IslandConceptSlice {
  islandElements: IslandElementDefinition[];
  islandSpecifications: IslandSpecification[];
  islandConceptDrafts: Record<string, Draft>;
  addIslandConcept: <K extends IslandConceptKind>(
    kind: K,
    draft: ResourceDocuments[K],
  ) => Promise<ResourceDocuments[K]>;
  updateIslandConceptDraft: (kind: IslandConceptKind, id: string, draft: Draft) => void;
  saveIslandConcept: (kind: IslandConceptKind, id: string) => Promise<void>;
  discardIslandConcept: (kind: IslandConceptKind, id: string) => void;
  resetIslandConcepts: () => void;
}

const unitId = (kind: IslandConceptKind, id: string) => `${kind}:${id}`;
const resources = (state: IslandConceptSlice, kind: IslandConceptKind): IslandConcept[] =>
  kind === 'island-element' ? state.islandElements : state.islandSpecifications;
const write = <K extends IslandConceptKind>(kind: K, resource: ResourceDocuments[K]) =>
  fileSystem.saveJson(resourceRegistry[kind].folder, resourceFileKey(kind, resource.id), resource);
function upsert<T extends IslandConcept>(entries: T[], entry: T): T[] {
  return entries.some(({ id }) => id === entry.id)
    ? entries.map((item) => (item.id === entry.id ? entry : item))
    : [...entries, entry];
}

export const createIslandConceptSlice: StateCreator<
  EditorStore,
  [['zustand/immer', never], ['zustand/devtools', never]],
  [],
  IslandConceptSlice
> = (set, get) => {
  const creating = new Set<string>();
  const saving = new Map<string, Promise<void>>();
  const find = (kind: IslandConceptKind, id: string) =>
    resources(get(), kind).find((entry) => entry.id === id);
  const store = (state: IslandConceptSlice, entry: IslandConcept) => {
    if ('intent' in entry) state.islandSpecifications = upsert(state.islandSpecifications, entry);
    else state.islandElements = upsert(state.islandElements, entry);
  };
  return {
    islandElements: [],
    islandSpecifications: [],
    islandConceptDrafts: {},
    addIslandConcept: async (kind, draft) => {
      const entry = normalizeResourceDocument(draft, kind);
      const projectPath = get().projectPath;
      const key = `${projectPath}:${unitId(kind, entry.id)}`;
      if (creating.has(key) || find(kind, entry.id)) throw new Error(`${entry.id} already exists.`);
      creating.add(key);
      try {
        await write(kind, entry);
        if (get().projectPath === projectPath) set((state) => store(state, entry));
        return entry;
      } finally {
        creating.delete(key);
      }
    },
    updateIslandConceptDraft: (kind, id, draft) => {
      const original = find(kind, id);
      if (!original) throw new Error(`Unknown island resource ${id}.`);
      if (JSON.stringify(draft) === JSON.stringify(original)) {
        get().discardIslandConcept(kind, id);
        return;
      }
      const unit = unitId(kind, id);
      set((state) => {
        state.islandConceptDrafts[unit] = draft;
      });
      useSaveStore.getState().markDirty(unit);
    },
    saveIslandConcept: async (kind, id) => {
      const original = find(kind, id);
      if (!original) throw new Error(`Unknown island resource ${id}.`);
      const unit = unitId(kind, id);
      const draft = get().islandConceptDrafts[unit];
      if (!draft) return;
      const key = `${get().projectPath}:${unit}`;
      const pending = saving.get(key);
      if (pending) return pending;
      const saves = useSaveStore.getState();
      const isCurrent = () => find(kind, id) === original;
      saves.markSaving(unit);
      const task = Promise.resolve().then(async () => {
        try {
          const entry = normalizeResourceDocument(draft as IslandConcept, kind);
          if (entry.id !== id) throw new Error('Island resource IDs cannot be changed.');
          await write(kind, entry);
          if (!isCurrent()) return;
          const savedLatest = get().islandConceptDrafts[unit] === draft;
          set((state) => {
            store(state, entry);
            if (savedLatest) delete state.islandConceptDrafts[unit];
          });
          if (savedLatest) saves.markSaved(unit);
          else if (get().islandConceptDrafts[unit]) saves.markDirty(unit);
        } catch (error) {
          if (isCurrent())
            saves.markError(
              unit,
              error instanceof ZodError
                ? prettifyError(error)
                : error instanceof Error
                  ? error.message
                  : String(error),
            );
          throw error;
        } finally {
          saving.delete(key);
        }
      });
      saving.set(key, task);
      return task;
    },
    discardIslandConcept: (kind, id) => {
      const unit = unitId(kind, id);
      set((state) => {
        delete state.islandConceptDrafts[unit];
      });
      useSaveStore.getState().clearUnit(unit);
    },
    resetIslandConcepts: () => {
      for (const { id } of get().islandElements)
        useSaveStore.getState().clearUnit(unitId('island-element', id));
      for (const { id } of get().islandSpecifications)
        useSaveStore.getState().clearUnit(unitId('island-specification', id));
      set({ islandElements: [], islandSpecifications: [], islandConceptDrafts: {} });
    },
  };
};
