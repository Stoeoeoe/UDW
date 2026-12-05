import { create } from 'zustand';
import type { BuildingKit } from '../types/building';
import type { ArchitectureKit } from '../lib/buildings/architectureKit';
import { loadKit } from '../lib/buildings/kitAssets';

export type ResolvedKitState =
  | { status: 'loading' }
  | { status: 'ready'; kit: ArchitectureKit }
  | { status: 'error'; error: string };

/** Loaded manifests are kept apart from the editable kit documents. */
interface ResolvedKitsStore {
  kits: Record<string, ResolvedKitState>;
  sources: Record<string, string>;
  resolve: (kit: BuildingKit) => Promise<void>;
  reset: () => void;
}

/** The latest request per kit; an older one that finishes later is dropped. */
const latestRequest = new Map<string, number>();

export const useResolvedKitsStore = create<ResolvedKitsStore>((set) => ({
  kits: {},
  sources: {},
  resolve: async (kit) => {
    const request = (latestRequest.get(kit.id) ?? 0) + 1;
    latestRequest.set(kit.id, request);
    set((state) => ({
      kits: { ...state.kits, [kit.id]: { status: 'loading' } },
      sources: { ...state.sources, [kit.id]: kit.source },
    }));
    let next: ResolvedKitState;
    try {
      next = { status: 'ready', kit: await loadKit(kit) };
    } catch (error) {
      next = { status: 'error', error: error instanceof Error ? error.message : String(error) };
    }
    if (latestRequest.get(kit.id) !== request) return;
    set((state) => ({ kits: { ...state.kits, [kit.id]: next } }));
  },
  reset: () => set({ kits: {}, sources: {} }),
}));
