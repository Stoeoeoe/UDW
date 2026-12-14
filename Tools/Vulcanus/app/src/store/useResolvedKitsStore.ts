import { create } from 'zustand';
import type { BuildingKit } from '../types/building';
import type { ArchitectureKit } from '../lib/buildings/architectureKit';
import { loadKit } from '../lib/buildings/kitAssets';
import type { BuildingMaterial } from '../lib/buildings/buildingMaterial';
import { fileSystem } from '../lib/fileSystem';

export type ResolvedKitState =
  | { status: 'loading' }
  | { status: 'ready'; kit: ArchitectureKit }
  | { status: 'error'; error: string };

/** The last export of a manifest's pieces from Blender. */
export type PieceExport = { busy: boolean; count?: number; error?: string };

/** Loaded manifests are kept apart from the editable kit documents. */
interface ResolvedKitsStore {
  kits: Record<string, ResolvedKitState>;
  sources: Record<string, string>;
  /** Per manifest path. */
  exports: Record<string, PieceExport>;
  resolve: (kit: BuildingKit, materials: BuildingMaterial[]) => Promise<void>;
  /**
   * Exports a manifest's pieces from its Blender file; the rewritten manifest then reloads its kits. Asked again while
   * one runs, it runs once more afterwards, so the last save is always exported.
   */
  exportPieces: (source: string) => Promise<void>;
  reset: () => void;
}

/** The latest request per kit; an older one that finishes later is dropped. */
const latestRequest = new Map<string, number>();
/** Manifests asked to export again while an export of theirs runs. */
const exportAgain = new Set<string>();

export const useResolvedKitsStore = create<ResolvedKitsStore>((set, get) => ({
  kits: {},
  sources: {},
  exports: {},
  resolve: async (kit, materials) => {
    const request = (latestRequest.get(kit.id) ?? 0) + 1;
    latestRequest.set(kit.id, request);
    // A kit read again from the same manifest stays on show until the new reading is ready, so its editor keeps its place.
    set((state) => ({
      kits: state.kits[kit.id]?.status === 'ready' && state.sources[kit.id] === kit.source
        ? state.kits : { ...state.kits, [kit.id]: { status: 'loading' } },
      sources: { ...state.sources, [kit.id]: kit.source },
    }));
    let next: ResolvedKitState;
    try {
      next = { status: 'ready', kit: await loadKit(kit, materials) };
    } catch (error) {
      next = { status: 'error', error: error instanceof Error ? error.message : String(error) };
    }
    if (latestRequest.get(kit.id) !== request) return;
    set((state) => ({ kits: { ...state.kits, [kit.id]: next } }));
  },
  exportPieces: async (source) => {
    if (get().exports[source]?.busy) {
      exportAgain.add(source);
      return;
    }
    const record = (state: PieceExport) => set((store) => ({ exports: { ...store.exports, [source]: state } }));
    record({ busy: true });
    try {
      record({ busy: false, count: await fileSystem.exportKitPieces(source) });
    } catch (error) {
      record({ busy: false, error: error instanceof Error ? error.message : String(error) });
    }
    if (exportAgain.delete(source)) await get().exportPieces(source);
  },
  reset: () => {
    exportAgain.clear();
    set({ kits: {}, sources: {}, exports: {} });
  },
}));
