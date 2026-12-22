import { recordResourceEdit } from '../recordResourceEdit';
import {
  resourceFileKey,
  resourceRegistry,
  resourceSchemaPath,
  normalizeResourceDocument,
} from '../../lib/resourceRegistry';
import { assertUniqueResourceIds } from '../../lib/resourceIds';
import { cancelPendingSaveUnit, scheduleSaveUnit, useSaveStore } from '../../lib/saveManager';
import { castDraft } from 'immer';
import type { EditorSliceCreator } from '../editorSliceCreator';
import type { BuildingKit } from '../../types/building';
import { fileSystem } from '../../lib/fileSystem';
import { isKitManifestPath } from '../../lib/buildings/architectureKit';
import { appearanceProblems, appearanceSchema } from '../../lib/buildings/kitAppearance';
import { useResolvedKitsStore } from '../useResolvedKitsStore';

export interface BuildingKitSlice {
  buildingKits: BuildingKit[];
  /** The last saved version of each kit, to tell unsaved edits apart. */
  savedBuildingKits: Record<string, BuildingKit>;
  buildingKitPast: Record<string, BuildingKit[]>;
  buildingKitFuture: Record<string, BuildingKit[]>;

  addBuildingKit: (buildingKit: BuildingKit) => Promise<void>;
  updateBuildingKit: (id: string, updates: Partial<BuildingKit>, options?: { separateUndoStep: boolean }) => void;
  deleteBuildingKit: (id: string) => Promise<void>;
  saveBuildingKit: (id: string) => Promise<void>;
  discardBuildingKit: (id: string) => void;
  undoBuildingKit: (id: string) => void;
  redoBuildingKit: (id: string) => void;
  resetBuildingKits: () => void;
}

/** What stops a kit from being written. The manifest is checked when it is read. */
export function validateBuildingKit(kit: BuildingKit): string[] {
  const errors: string[] = [];
  if (!kit.name.trim()) errors.push('The kit needs a name.');
  if (!isKitManifestPath(kit.source)) errors.push('The kit needs a 3D kit manifest (.json).');
  if (kit.appearance !== undefined) {
    const result = appearanceSchema.safeParse(kit.appearance);
    const store = useResolvedKitsStore.getState();
    const loaded = store.kits[kit.id];
    if (!result.success) errors.push(...result.error.issues.map((issue) => issue.message));
    else if (loaded?.status === 'ready' && store.sources[kit.id] === kit.source)
      errors.push(...appearanceProblems(result.data, loaded.kit));
  }
  return errors;
}

const lastEditAt = new Map<string, number>();

const same = (a: BuildingKit | undefined, b: BuildingKit | undefined) =>
  JSON.stringify(a) === JSON.stringify(b);

const saveUnitOf = (id: string) => `building-kit:${id}`;

const write = (buildingKit: BuildingKit) =>
  fileSystem.saveJson(
    resourceRegistry['building-kit'].folder,
    resourceFileKey('building-kit', buildingKit.id),
    { $schema: resourceSchemaPath('building-kit'), ...buildingKit },
  );

export const createBuildingKitSlice: EditorSliceCreator<BuildingKitSlice> = (set, get) => {
  const find = (id: string) => get().buildingKits.find((entry) => entry.id === id);

  // Dirty means different from the saved file, so undoing back to it clears the mark.
  const syncDirty = (id: string) => {
    const unit = saveUnitOf(id);
    if (same(find(id), get().savedBuildingKits[id])) {
      cancelPendingSaveUnit(unit);
      useSaveStore.getState().clearUnit(unit);
      return;
    }
    const projectPath = get().projectPath;
    scheduleSaveUnit(unit, async () => {
      if (get().projectPath === projectPath) await get().saveBuildingKit(id);
    });
  };

  const replace = (id: string, buildingKit: BuildingKit | undefined) =>
    set((state) => {
      const index = state.buildingKits.findIndex((entry) => entry.id === id);
      if (!buildingKit) {
        if (index >= 0) state.buildingKits.splice(index, 1);
      } else if (index >= 0) state.buildingKits[index] = castDraft(buildingKit);
      else state.buildingKits.push(castDraft(buildingKit));
    });

  const history = (direction: 'undo' | 'redo', id: string) => {
    const from = direction === 'undo' ? 'buildingKitPast' : 'buildingKitFuture';
    const to = direction === 'undo' ? 'buildingKitFuture' : 'buildingKitPast';
    const stack = get()[from][id];
    const previous = stack?.[stack.length - 1];
    const current = find(id);
    if (!previous || !current) return;
    set((state) => {
      state[from][id].pop();
      (state[to][id] ??= []).push(castDraft(current));
    });
    replace(id, previous);
    lastEditAt.delete(id);
    syncDirty(id);
  };

  return {
    buildingKits: [],
    savedBuildingKits: {},
    buildingKitPast: {},
    buildingKitFuture: {},

    addBuildingKit: async (buildingKit) => {
      buildingKit = normalizeResourceDocument(buildingKit, 'building-kit', get().project?.idPrefix);
      assertUniqueResourceIds([...get().buildingKits, buildingKit]);
      replace(buildingKit.id, buildingKit);
      await write(buildingKit);
      set((state) => {
        state.savedBuildingKits[buildingKit.id] = castDraft(buildingKit);
      });
    },

    updateBuildingKit: (id, updates, options) => {
      const before = find(id);
      if (!before) throw new Error(`Unknown kit ${id}.`);
      const merged = { ...before, ...updates, id: before.id };
      if (same(before, merged)) return;
      if (options?.separateUndoStep) lastEditAt.delete(id);
      set((state) => {
        recordResourceEdit(lastEditAt, state.buildingKitPast[id] ??= [], castDraft(before));
        state.buildingKitFuture[id] = [];
      });
      if (options?.separateUndoStep) lastEditAt.delete(id);
      replace(id, merged);
      syncDirty(id);
    },

    deleteBuildingKit: async (id) => {
      cancelPendingSaveUnit(saveUnitOf(id));
      await fileSystem.deleteJson(
        resourceRegistry['building-kit'].folder,
        resourceFileKey('building-kit', id),
      );
      useSaveStore.getState().clearUnit(saveUnitOf(id));
      set((state) => {
        state.buildingKits = state.buildingKits.filter((entry) => entry.id !== id);
        delete state.savedBuildingKits[id];
        delete state.buildingKitPast[id];
        delete state.buildingKitFuture[id];
      });
    },

    saveBuildingKit: async (id) => {
      const unit = saveUnitOf(id);
      const buildingKit = find(id);
      cancelPendingSaveUnit(unit);
      if (!buildingKit) return;
      const saves = useSaveStore.getState();
      const errors = validateBuildingKit(buildingKit);
      if (errors.length) {
        saves.markError(unit, errors.join(' '));
        return;
      }
      saves.markSaving(unit);
      try {
        await write(buildingKit);
        set((state) => {
          state.savedBuildingKits[id] = castDraft(buildingKit);
        });
        if (same(find(id), buildingKit)) saves.markSaved(unit);
        else syncDirty(id);
      } catch (error) {
        saves.markError(unit, error instanceof Error ? error.message : 'Unknown error');
      }
    },

    discardBuildingKit: (id) => {
      cancelPendingSaveUnit(saveUnitOf(id));
      const saved = get().savedBuildingKits[id];
      if (saved) replace(id, saved);
      set((state) => {
        delete state.buildingKitPast[id];
        delete state.buildingKitFuture[id];
      });
      lastEditAt.delete(id);
      useSaveStore.getState().clearUnit(saveUnitOf(id));
    },

    undoBuildingKit: (id) => history('undo', id),
    redoBuildingKit: (id) => history('redo', id),

    resetBuildingKits: () => {
      for (const id of new Set([
        ...get().buildingKits.map((entry) => entry.id),
        ...Object.keys(get().savedBuildingKits),
      ])) {
        cancelPendingSaveUnit(saveUnitOf(id));
        useSaveStore.getState().clearUnit(saveUnitOf(id));
      }
      lastEditAt.clear();
      set({
        buildingKits: [],
        savedBuildingKits: {},
        buildingKitPast: {},
        buildingKitFuture: {},
      });
    },
  };
};
