import type { EditorSliceCreator } from '../editorSliceCreator';
import { prettifyError, ZodError } from 'zod';
import { fileSystem } from '../../lib/fileSystem';
import type { IslandElementDefinition, IslandSpecification } from '../../lib/islandPlanningModel';
import type { Plant, PlantElement } from '../../lib/plants';
import type { BiomeDefinition } from '../../lib/biomes';
import {
  normalizeResourceDocument,
  resourceFileKey,
  resourceRegistry,
  type ResourceDocuments,
} from '../../lib/resourceRegistry';
import { useSaveStore } from '../../lib/saveManager';

export type IslandConceptKind = 'island-element' | 'island-specification';
type ConceptKind = IslandConceptKind | 'plant' | 'plant-element' | 'biome';
type Concept = ResourceDocuments[ConceptKind];
type Draft = Record<string, unknown>;

export interface IslandConceptSlice {
  islandElements: IslandElementDefinition[];
  islandSpecifications: IslandSpecification[];
  plants: Plant[];
  plantElements: PlantElement[];
  biomes: BiomeDefinition[];
  islandConceptDrafts: Record<string, Draft>;
  islandConceptPast: Record<string, Draft[]>;
  islandConceptFuture: Record<string, Draft[]>;
  addIslandConcept: <K extends ConceptKind>(
    kind: K,
    draft: ResourceDocuments[K],
  ) => Promise<ResourceDocuments[K]>;
  updateIslandConceptDraft: (kind: ConceptKind, id: string, draft: Draft) => void;
  saveIslandConcept: (kind: ConceptKind, id: string) => Promise<void>;
  discardIslandConcept: (kind: ConceptKind, id: string) => void;
  undoIslandConcept: (kind: ConceptKind, id: string) => void;
  redoIslandConcept: (kind: ConceptKind, id: string) => void;
  resetIslandConcepts: () => void;
}

const unitId = (kind: ConceptKind, id: string) => `${kind}:${id}`;
const sameDraft = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);
const resources = (state: IslandConceptSlice, kind: ConceptKind): Concept[] => {
  switch (kind) {
    case 'island-element': return state.islandElements;
    case 'island-specification': return state.islandSpecifications;
    case 'plant': return state.plants;
    case 'plant-element': return state.plantElements;
    case 'biome': return state.biomes;
  }
};
const write = <K extends ConceptKind>(kind: K, resource: ResourceDocuments[K]) =>
  fileSystem.saveJson(resourceRegistry[kind].folder, resourceFileKey(kind, resource.id), resource);
function upsert<T extends Concept>(entries: T[], entry: T): T[] {
  return entries.some(({ id }) => id === entry.id)
    ? entries.map((item) => (item.id === entry.id ? entry : item))
    : [...entries, entry];
}

export const createIslandConceptSlice: EditorSliceCreator<IslandConceptSlice> = (set, get) => {
  const creating = new Set<string>();
  const saving = new Map<string, Promise<void>>();
  const find = (kind: ConceptKind, id: string) =>
    resources(get(), kind).find((entry) => entry.id === id);
  const isSaving = (unit: string) => saving.has(`${get().projectPath}:${unit}`);
  function applyDraft(
    unit: string,
    draft: Draft,
    original: Draft,
    updateHistory: (state: IslandConceptSlice) => void,
  ) {
    const dirty = !sameDraft(draft, original);
    const pending = isSaving(unit);
    set((state) => {
      updateHistory(state);
      if (dirty || pending) state.islandConceptDrafts[unit] = draft;
      else delete state.islandConceptDrafts[unit];
    });
    if (pending) return;
    if (dirty) useSaveStore.getState().markDirty(unit);
    else useSaveStore.getState().clearUnit(unit);
  }
  function history(kind: ConceptKind, id: string, undo: boolean) {
    const original = find(kind, id);
    if (!original) return;
    const unit = unitId(kind, id);
    const state = get();
    const source = undo ? state.islandConceptPast : state.islandConceptFuture;
    const entries = source[unit] ?? [];
    const snapshot = entries.at(-1);
    if (!snapshot) return;
    const current = state.islandConceptDrafts[unit] ?? original;
    applyDraft(unit, snapshot, original, (next) => {
      const from = undo ? next.islandConceptPast : next.islandConceptFuture;
      const into = undo ? next.islandConceptFuture : next.islandConceptPast;
      from[unit] = entries.slice(0, -1);
      into[unit] = [...(into[unit] ?? []), current].slice(-50);
    });
  }
  const store = <K extends ConceptKind>(state: IslandConceptSlice, kind: K, entry: ResourceDocuments[K]) => {
    switch (kind) {
      case 'plant-element':
        state.plantElements = upsert(state.plantElements, entry as PlantElement);
        break;
      case 'island-specification':
        state.islandSpecifications = upsert(state.islandSpecifications, entry as IslandSpecification);
        break;
      case 'plant':
        state.plants = upsert(state.plants, entry as Plant);
        break;
      case 'biome':
        state.biomes = upsert(state.biomes, entry as BiomeDefinition);
        break;
      case 'island-element':
        state.islandElements = upsert(state.islandElements, entry as IslandElementDefinition);
        break;
    }
  };
  return {
    islandElements: [],
    islandSpecifications: [],
    plants: [],
    plantElements: [],
    biomes: [],
    islandConceptDrafts: {},
    islandConceptPast: {},
    islandConceptFuture: {},
    addIslandConcept: async (kind, draft) => {
      const entry = normalizeResourceDocument(draft, kind);
      const projectPath = get().projectPath;
      const key = `${projectPath}:${unitId(kind, entry.id)}`;
      if (creating.has(key) || find(kind, entry.id)) throw new Error(`${entry.id} already exists.`);
      creating.add(key);
      try {
        await write(kind, entry);
        if (get().projectPath === projectPath) set((state) => store(state, kind, entry));
        return entry;
      } finally {
        creating.delete(key);
      }
    },
    updateIslandConceptDraft: (kind, id, draft) => {
      const original = find(kind, id);
      if (!original) throw new Error(`Unknown resource ${id}.`);
      const unit = unitId(kind, id);
      const previous = get().islandConceptDrafts[unit] ?? original;
      if (sameDraft(draft, previous)) return;
      applyDraft(unit, draft, original, (state) => {
        state.islandConceptPast[unit] = [...(state.islandConceptPast[unit] ?? []), previous].slice(
          -50,
        );
        delete state.islandConceptFuture[unit];
      });
    },
    undoIslandConcept: (kind, id) => history(kind, id, true),
    redoIslandConcept: (kind, id) => history(kind, id, false),
    saveIslandConcept: async (kind, id) => {
      const original = find(kind, id);
      if (!original) throw new Error(`Unknown resource ${id}.`);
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
          const entry = normalizeResourceDocument(draft as Concept, kind);
          if (entry.id !== id) throw new Error('Resource IDs cannot be changed.');
          await write(kind, entry);
          if (!isCurrent()) return;
          const latest = get().islandConceptDrafts[unit];
          const savedLatest =
            latest === draft || (latest !== undefined && sameDraft(latest, entry));
          set((state) => {
            store(state, kind, entry);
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
        delete state.islandConceptPast[unit];
        delete state.islandConceptFuture[unit];
      });
      useSaveStore.getState().clearUnit(unit);
    },
    resetIslandConcepts: () => {
      for (const { id } of get().islandElements)
        useSaveStore.getState().clearUnit(unitId('island-element', id));
      for (const { id } of get().islandSpecifications)
        useSaveStore.getState().clearUnit(unitId('island-specification', id));
      for (const { id } of get().plants)
        useSaveStore.getState().clearUnit(unitId('plant', id));
      for (const { id } of get().plantElements)
        useSaveStore.getState().clearUnit(unitId('plant-element', id));
      for (const { id } of get().biomes)
        useSaveStore.getState().clearUnit(unitId('biome', id));
      set({
        islandElements: [],
        islandSpecifications: [],
        plants: [],
        plantElements: [],
        biomes: [],
        islandConceptDrafts: {},
        islandConceptPast: {},
        islandConceptFuture: {},
      });
    },
  };
};
