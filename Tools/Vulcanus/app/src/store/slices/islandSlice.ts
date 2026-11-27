import type { StateCreator } from 'zustand';
import { fileSystem } from '../../lib/fileSystem';
import { assertUniqueResourceIds, qualifyResourceId } from '../../lib/resourceIds';
import { resourceFileKey, resourceRegistry } from '../../lib/resourceRegistry';
import { defaultSandbankRecipe } from '../../lib/sandbank';
import { generateIsland } from '../../lib/islandTerrain';
import { packIsland, type IslandResource } from '../../lib/sandbankFile';
import { cancelPendingSaveUnit, scheduleSaveUnit, useSaveStore } from '../../lib/saveManager';
import type { EditorStore } from '../useEditorStore';

export interface IslandSlice {
  islands: IslandResource[];
  savedIslands: Record<string, IslandResource>;
  addIsland: (info: Omit<IslandResource, 'terrain'>) => Promise<void>;
  updateIsland: (id: string, updates: Partial<Omit<IslandResource, 'id'>>) => void;
  deleteIsland: (id: string) => Promise<void>;
  saveIsland: (id: string) => Promise<void>;
  discardIsland: (id: string) => Promise<void>;
  resetIslands: () => void;
}

const saveUnit = (id: string) => `island:${id}`;

const write = ({ terrain, ...metadata }: IslandResource) =>
  fileSystem.saveJson(resourceRegistry.island.folder, resourceFileKey('island', metadata.id), {
    ...metadata,
    ...packIsland(terrain),
  });

export const createIslandSlice: StateCreator<
  EditorStore,
  [['zustand/immer', never], ['zustand/devtools', never]],
  [],
  IslandSlice
> = (set, get) => {
  const writes = new Map<IslandResource, Promise<void>>();
  const find = (id: string) => get().islands.find((island) => island.id === id);
  const pendingWrite = (id: string) => {
    const saved = get().savedIslands[id];
    return saved && writes.get(saved);
  };
  const clear = (id: string) => {
    cancelPendingSaveUnit(saveUnit(id));
    useSaveStore.getState().clearUnit(saveUnit(id));
  };

  return {
    islands: [],
    savedIslands: {},
    addIsland: async (info) => {
      const project = get().project;
      const island = {
        ...info,
        id: qualifyResourceId(info.id, project?.idPrefix),
        terrain: generateIsland('base:sandbank', defaultSandbankRecipe),
      };
      assertUniqueResourceIds([...get().islands, island]);
      await write(island);
      if (get().project !== project) return;
      set((state) => {
        state.islands.push(island);
        state.savedIslands[island.id] = island;
      });
    },
    updateIsland: (id, updates) => {
      const before = find(id);
      if (!before) throw new Error(`Unknown island ${id}.`);
      set((state) => ({
        islands: state.islands.map((island) =>
          island.id === id ? { ...before, ...updates } : island,
        ),
      }));
      const projectPath = get().projectPath;
      scheduleSaveUnit(saveUnit(id), async () => {
        if (get().projectPath === projectPath) await get().saveIsland(id);
      });
    },
    saveIsland: async (id) => {
      const projectPath = get().projectPath;
      for (let pending = pendingWrite(id); pending; pending = pendingWrite(id)) {
        await pending.catch(() => undefined);
      }
      if (get().projectPath !== projectPath) return;
      const island = find(id);
      const saved = get().savedIslands[id];
      if (!island || island === saved) return;
      const unit = saveUnit(id);
      cancelPendingSaveUnit(unit);
      const saves = useSaveStore.getState();
      saves.markSaving(unit);
      const task = Promise.resolve().then(() => write(island));
      writes.set(saved, task);
      try {
        await task;
        if (get().savedIslands[id] !== saved) return;
        set((state) => {
          state.savedIslands[id] = island;
        });
        if (find(id) === island) saves.markSaved(unit);
      } catch (error) {
        if (get().savedIslands[id] === saved) {
          saves.markError(unit, error instanceof Error ? error.message : String(error));
        }
        throw error;
      } finally {
        writes.delete(saved);
      }
    },
    deleteIsland: async (id) => {
      cancelPendingSaveUnit(saveUnit(id));
      await pendingWrite(id)?.catch(() => undefined);
      await fileSystem.deleteJson(resourceRegistry.island.folder, resourceFileKey('island', id));
      set((state) => {
        state.islands = state.islands.filter((island) => island.id !== id);
        delete state.savedIslands[id];
      });
      clear(id);
    },
    discardIsland: async (id) => {
      cancelPendingSaveUnit(saveUnit(id));
      await pendingWrite(id)?.catch(() => undefined);
      const saved = get().savedIslands[id];
      set((state) => ({
        islands: state.islands.map((island) => (island.id === id ? saved : island)),
      }));
      clear(id);
    },
    resetIslands: () => {
      get().islands.forEach((island) => clear(island.id));
      set({ islands: [], savedIslands: {} });
    },
  };
};
