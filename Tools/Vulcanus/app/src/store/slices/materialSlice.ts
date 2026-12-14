import { castDraft } from 'immer';
import { recordResourceEdit } from '../recordResourceEdit';
import {
  normalizeResourceDocument,
  resourceFileKey,
  resourceRegistry,
  resourceSchemaPath,
} from '../../lib/resourceRegistry';
import { assertUniqueResourceIds } from '../../lib/resourceIds';
import { cancelPendingSaveUnit, scheduleSaveUnit, useSaveStore } from '../../lib/saveManager';
import { fileSystem } from '../../lib/fileSystem';
import { materialProblems, type BuildingMaterial } from '../../lib/buildings/buildingMaterial';
import type { EditorSliceCreator } from '../editorSliceCreator';

export interface MaterialSlice {
  /** The shared material library every kit lays its surfaces from. */
  materials: BuildingMaterial[];
  /** The last saved version of each material, to tell unsaved edits apart. */
  savedMaterials: Record<string, BuildingMaterial>;
  materialPast: Record<string, BuildingMaterial[]>;
  materialFuture: Record<string, BuildingMaterial[]>;

  addMaterial: (material: BuildingMaterial) => Promise<void>;
  updateMaterial: (id: string, updates: Partial<BuildingMaterial>) => void;
  deleteMaterial: (id: string) => Promise<void>;
  saveMaterial: (id: string) => Promise<void>;
  discardMaterial: (id: string) => void;
  undoMaterial: (id: string) => void;
  redoMaterial: (id: string) => void;
  resetMaterials: () => void;
}

const lastEditAt = new Map<string, number>();

const same = (a: BuildingMaterial | undefined, b: BuildingMaterial | undefined) =>
  JSON.stringify(a) === JSON.stringify(b);

const saveUnitOf = (id: string) => `material:${id}`;

const write = (material: BuildingMaterial) =>
  fileSystem.saveJson(resourceRegistry.material.folder, resourceFileKey('material', material.id), {
    ...material,
    $schema: resourceSchemaPath('material'),
  });

export const createMaterialSlice: EditorSliceCreator<MaterialSlice> = (set, get) => {
  const find = (id: string) => get().materials.find((entry) => entry.id === id);

  // Dirty means different from the saved file, so undoing back to it clears the mark.
  const syncDirty = (id: string) => {
    const unit = saveUnitOf(id);
    if (same(find(id), get().savedMaterials[id])) {
      cancelPendingSaveUnit(unit);
      useSaveStore.getState().clearUnit(unit);
      return;
    }
    const projectPath = get().projectPath;
    scheduleSaveUnit(unit, async () => {
      if (get().projectPath === projectPath) await get().saveMaterial(id);
    });
  };

  const replace = (id: string, material: BuildingMaterial | undefined) =>
    set((state) => {
      const index = state.materials.findIndex((entry) => entry.id === id);
      if (!material) {
        if (index >= 0) state.materials.splice(index, 1);
      } else if (index >= 0) state.materials[index] = castDraft(material);
      else state.materials.push(castDraft(material));
    });

  const history = (direction: 'undo' | 'redo', id: string) => {
    const from = direction === 'undo' ? 'materialPast' : 'materialFuture';
    const to = direction === 'undo' ? 'materialFuture' : 'materialPast';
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
    materials: [],
    savedMaterials: {},
    materialPast: {},
    materialFuture: {},

    addMaterial: async (material) => {
      material = normalizeResourceDocument(material, 'material', get().project?.idPrefix);
      assertUniqueResourceIds([...get().materials, material]);
      replace(material.id, material);
      await write(material);
      set((state) => {
        state.savedMaterials[material.id] = castDraft(material);
      });
    },

    updateMaterial: (id, updates) => {
      const before = find(id);
      if (!before) throw new Error(`Unknown material ${id}.`);
      const merged = { ...before, ...updates, id: before.id };
      if (same(before, merged)) return;
      set((state) => {
        recordResourceEdit(lastEditAt, state.materialPast[id] ??= [], castDraft(before));
        state.materialFuture[id] = [];
      });
      replace(id, merged);
      syncDirty(id);
    },

    deleteMaterial: async (id) => {
      cancelPendingSaveUnit(saveUnitOf(id));
      useSaveStore.getState().clearUnit(saveUnitOf(id));
      set((state) => {
        state.materials = state.materials.filter((entry) => entry.id !== id);
        delete state.savedMaterials[id];
        delete state.materialPast[id];
        delete state.materialFuture[id];
      });
      await fileSystem.deleteJson(resourceRegistry.material.folder, resourceFileKey('material', id));
    },

    saveMaterial: async (id) => {
      const unit = saveUnitOf(id);
      const material = find(id);
      cancelPendingSaveUnit(unit);
      if (!material) return;
      const saves = useSaveStore.getState();
      const errors = materialProblems(material, get().materials);
      if (errors.length) {
        saves.markError(unit, errors.join(' '));
        return;
      }
      saves.markSaving(unit);
      try {
        await write(material);
        set((state) => {
          state.savedMaterials[id] = castDraft(material);
        });
        if (same(find(id), material)) saves.markSaved(unit);
        else syncDirty(id);
      } catch (error) {
        saves.markError(unit, error instanceof Error ? error.message : 'Unknown error');
      }
    },

    discardMaterial: (id) => {
      cancelPendingSaveUnit(saveUnitOf(id));
      const saved = get().savedMaterials[id];
      if (saved) replace(id, saved);
      set((state) => {
        delete state.materialPast[id];
        delete state.materialFuture[id];
      });
      lastEditAt.delete(id);
      useSaveStore.getState().clearUnit(saveUnitOf(id));
    },

    undoMaterial: (id) => history('undo', id),
    redoMaterial: (id) => history('redo', id),

    resetMaterials: () => {
      for (const id of new Set([...get().materials.map(({ id }) => id), ...Object.keys(get().savedMaterials)])) {
        cancelPendingSaveUnit(saveUnitOf(id));
        useSaveStore.getState().clearUnit(saveUnitOf(id));
      }
      lastEditAt.clear();
      set({ materials: [], savedMaterials: {}, materialPast: {}, materialFuture: {} });
    },
  };
};
