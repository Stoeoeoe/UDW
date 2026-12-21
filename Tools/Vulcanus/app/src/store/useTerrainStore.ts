import { create } from 'zustand';
import { fileSystem } from '../lib/fileSystem';
import { cancelPendingSaveUnit, scheduleSaveUnit, useSaveStore } from '../lib/saveManager';
import { prepareTerrainPalette, terrainPaletteFilename, type Palette, type Surface, type Transition } from '../lib/terrainPalette';
import { registerWorkspaceTabSaveOverride } from '../lib/workspaceSaveOverrides';
import { checkRockType, ROCK_TYPE_REFERENCE } from '../lib/rockTypes';

type Manifest = Omit<Palette, 'surfaces' | 'transitions' | 'rockTypes'> & { surfaces: string[]; rockTypes?: string[] };
type SurfaceFile = Surface & { transitions: Omit<Transition, 'from'>[] };
type History = { past: Palette[]; future: Palette[] };
export const terrainSaveUnit = (surfaceId?: string) => surfaceId ? `terrain:${surfaceId}` : 'terrain';
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

function replaceResource(current: Palette, next: Palette, surfaceId?: string): Palette {
  if (!surfaceId) {
    const { surfaces, transitions, rockTypes } = current;
    return { ...next, surfaces, transitions, rockTypes };
  }
  return {
    ...current,
    surfaces: current.surfaces.map((surface) =>
      surface.id === surfaceId ? next.surfaces.find((entry) => entry.id === surfaceId)! : surface),
    transitions: [...current.transitions.filter((edge) => edge.from !== surfaceId),
      ...next.transitions.filter((edge) => edge.from === surfaceId)],
  };
}

function resourceData(palette: Palette, surfaceId?: string) {
  if (!surfaceId) {
    const { surfaces: _surfaces, transitions: _transitions, rockTypes: _rockTypes, ...settings } = palette;
    return settings;
  }
  const surface = palette.surfaces.find((entry) => entry.id === surfaceId);
  if (!surface) throw new Error(`Unknown terrain resource '${surfaceId}'.`);
  return { ...surface, transitions: palette.transitions.filter((edge) => edge.from === surfaceId)
    .map(({ into, width, roughness }) => ({ into, width, roughness })) };
}

interface TerrainState {
  palette: Palette | null;
  surfaces: Surface[];
  loadError: string | null;
  histories: Record<string, History>;
  load: () => Promise<void>;
  sourcePath: (surfaceId: string) => string;
  edit: (surfaceId: string | undefined, update: (palette: Palette) => Palette, group?: symbol) => void;
  history: (direction: 'undo' | 'redo', surfaceId?: string) => void;
  save: (surfaceId?: string) => Promise<void>;
  saveAll: () => Promise<void>;
  discard: (surfaceId?: string) => Promise<void>;
  reset: () => void;
}

export const useTerrainStore = create<TerrainState>((set, get) => {
  let session = 0;
  let loading: Promise<void> | undefined;
  let writing: Promise<void> | undefined;
  let saved: Palette | null = null;
  let references = new Map<string, string>();
  // The palette's rock type files, written back as it lists them.
  let rockTypeReferences: string[] | undefined;
  const groups = new Map<string, symbol | undefined>();
  const changed = (surfaceId?: string) => {
    const current = get().palette;
    return !!current && !!saved && !same(resourceData(current, surfaceId), resourceData(saved, surfaceId));
  };
  const sync = (surfaceId?: string) => {
    const unit = terrainSaveUnit(surfaceId);
    if (changed(surfaceId)) scheduleSaveUnit(unit, () => get().save(surfaceId));
    else {
      cancelPendingSaveUnit(unit);
      useSaveStore.getState().clearUnit(unit);
    }
  };

  async function write(ids: (string | undefined)[]) {
    const opened = session;
    while (writing && opened === session) await writing.catch(() => undefined);
    const palette = get().palette;
    if (opened !== session || !palette || !saved) return;
    ids = ids.filter(changed);
    if (!ids.length) return;
    const saves = useSaveStore.getState();
    for (const id of ids) {
      const unit = terrainSaveUnit(id);
      cancelPendingSaveUnit(unit);
      groups.delete(unit);
      saves.markSaving(unit);
    }
    writing = Promise.resolve().then(async () => {
      try {
        const candidate = ids.reduce<Palette>((current, id) => replaceResource(current, palette, id), saved!);
        const source = prepareTerrainPalette(candidate);
        for (const id of ids) {
          if (opened !== session) return;
          const data = resourceData(source, id);
          if (id) await fileSystem.saveJson('terrain', references.get(id)!.slice('terrain/'.length), data);
          else await fileSystem.saveJson('', terrainPaletteFilename,
            { ...data, surfaces: [...references.values()], ...(rockTypeReferences && { rockTypes: rockTypeReferences }) });
          if (opened !== session) return;
          const current = get().palette!;
          saved = replaceResource(saved!, source, id);
          if (same(resourceData(current, id), resourceData(palette, id)))
            set({ palette: replaceResource(current, source, id), surfaces: saved.surfaces });
          else if (id) set({ surfaces: saved.surfaces });
          if (changed(id)) sync(id);
          else saves.markSaved(terrainSaveUnit(id));
        }
      } catch (error) {
        if (opened === session)
          for (const id of ids.filter(changed)) saves.markError(terrainSaveUnit(id), String(error));
        throw error;
      }
    }).finally(() => {
      if (opened === session) writing = undefined;
    });
    return writing;
  }

  return {
    palette: null, surfaces: [], loadError: null, histories: {},
    sourcePath: (surfaceId) => {
      const source = references.get(surfaceId);
      if (!source) throw new Error(`Unknown terrain resource '${surfaceId}'.`);
      return source;
    },
    load: async () => {
      if (get().palette) return;
      if (loading) return loading;
      const opened = session;
      set({ loadError: null });
      loading = (async () => {
        const manifest = await fileSystem.readJson('', terrainPaletteFilename) as Manifest | null;
        if (!manifest) return;
        if (!Array.isArray(manifest.surfaces) || !manifest.surfaces.length)
          throw new Error('The terrain palette needs terrain resource references.');
        if (opened !== session) return;
        const entries = await Promise.all(manifest.surfaces.map(async (reference) => {
          if (!/^terrain\/[a-z0-9_-]+\.terrain\.json$/.test(reference))
            throw new Error(`Invalid terrain resource reference '${reference}'.`);
          const surface = await fileSystem.readJson('terrain', reference.slice('terrain/'.length)) as SurfaceFile | null;
          if (!surface?.id) throw new Error(`Could not read terrain resource '${reference}'.`);
          return { reference, surface };
        }));
        if (opened !== session) return;
        references = new Map(entries.map(({ reference, surface }) => [surface.id, reference]));
        if (references.size !== entries.length) throw new Error('Terrain resource IDs must be unique.');
        const surfaces = entries.map(({ surface: { transitions: _transitions, ...surface } }) => surface);
        const transitions = entries.flatMap(({ surface }) => surface.transitions.map((edge) => ({ ...edge, from: surface.id })));
        const rockTypes = await Promise.all((manifest.rockTypes ?? []).map(async (reference) => {
          if (!ROCK_TYPE_REFERENCE.test(reference)) throw new Error(`Invalid rock type reference '${reference}'.`);
          return checkRockType(await fileSystem.readJson('terrain', reference.slice('terrain/'.length)), reference);
        }));
        if (opened !== session) return;
        rockTypeReferences = manifest.rockTypes;
        const palette = { ...manifest, surfaces, transitions, rockTypes };
        saved = palette;
        set({ palette, surfaces });
      })().catch((error: unknown) => {
        if (opened === session) set({ loadError: String(error) });
      }).finally(() => {
        if (opened === session) loading = undefined;
      });
      return loading;
    },
    edit: (id, update, group) => {
      const { palette, histories } = get();
      if (!palette) return;
      const next = replaceResource(palette, update(palette), id);
      if (same(resourceData(next, id), resourceData(palette, id))) return;
      const unit = terrainSaveUnit(id);
      const past = histories[unit]?.past ?? [];
      const merge = group !== undefined && groups.get(unit) === group;
      groups.set(unit, group);
      set({ palette: next, histories: { ...histories, [unit]: { past: merge ? past : [...past.slice(-49), palette], future: [] } } });
      sync(id);
    },
    history: (direction, id) => {
      const { palette, histories } = get();
      const unit = terrainSaveUnit(id);
      const history = histories[unit];
      if (!palette || !history) return;
      const { past, future } = history;
      const prior = (direction === 'undo' ? past : future).at(-1);
      if (!prior) return;
      groups.delete(unit);
      set({ palette: replaceResource(palette, prior, id), histories: { ...histories, [unit]: direction === 'undo'
        ? { past: past.slice(0, -1), future: [...future, palette] }
        : { past: [...past, palette], future: future.slice(0, -1) } } });
      sync(id);
    },
    save: (id) => write([id]),
    saveAll: () => write([undefined, ...references.keys()]),
    discard: async (id) => {
      const opened = session;
      if (writing) await writing.catch(() => undefined);
      const { palette, histories } = get();
      if (opened !== session || !palette || !saved) return;
      const unit = terrainSaveUnit(id);
      groups.delete(unit);
      set({ palette: replaceResource(palette, saved, id), histories: { ...histories, [unit]: { past: [], future: [] } } });
      sync(id);
    },
    reset: () => {
      session++;
      writing = loading = undefined;
      saved = null;
      groups.clear();
      for (const id of [undefined, ...references.keys()]) {
        const unit = terrainSaveUnit(id);
        cancelPendingSaveUnit(unit);
        useSaveStore.getState().clearUnit(unit);
      }
      references = new Map();
      rockTypeReferences = undefined;
      set({ palette: null, surfaces: [], loadError: null, histories: {} });
    },
  };
});

registerWorkspaceTabSaveOverride('terrain', {
  saveTab: (tab) => tab.document.kind === 'terrain' ? useTerrainStore.getState().save(tab.document.surfaceId) : Promise.resolve(),
  saveAll: () => useTerrainStore.getState().saveAll(),
  discardTab: (tab) => tab.document.kind === 'terrain' ? useTerrainStore.getState().discard(tab.document.surfaceId) : Promise.resolve(),
});
