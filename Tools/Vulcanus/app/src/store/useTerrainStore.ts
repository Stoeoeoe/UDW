import { create } from 'zustand';
import { fileSystem } from '../lib/fileSystem';
import type { ResourceFolder } from '../lib/resourceRegistry';
import { cancelPendingSaveUnit, scheduleSaveUnit, useSaveStore } from '../lib/saveManager';
import { prepareTerrainPalette, terrainPaletteFilename, type Palette, type Surface, type Transition } from '../lib/terrainPalette';
import { registerWorkspaceTabSaveOverride } from '../lib/workspaceSaveOverrides';
import { checkRockType, ROCK_TYPE_REFERENCE, type RockType } from '../lib/rockTypes';

type Manifest = Omit<Palette, 'surfaces' | 'transitions' | 'rockTypes'> & { surfaces: string[]; rockTypes?: string[] };
type SurfaceFile = Surface & { transitions: Omit<Transition, 'from'>[] };
type History = { past: Palette[]; future: Palette[] };
/** A terrain resource's save unit: the palette's settings without an id, else a surface's or rock type's. */
export const terrainSaveUnit = (surfaceId?: string) => surfaceId ? `terrain:${surfaceId}` : 'terrain';

/** A surface the palette lists: its project-relative path, in any folder. */
const SURFACE_REFERENCE = /^(?:[^\\/:.][^\\/:]*\/)*[a-z0-9_-]+\.terrain\.json$/;

/** The folder and filename of a path the palette lists. */
const split = (reference: string) => {
  const slash = reference.lastIndexOf('/');
  return [reference.slice(0, Math.max(0, slash)), reference.slice(slash + 1)] as const;
};
const readReference = (reference: string) => fileSystem.readJson(...split(reference));
const saveReference = (reference: string, data: unknown) => {
  const [folder, name] = split(reference);
  return fileSystem.saveJson(folder as ResourceFolder, name, data);
};
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const isRockType = (palette: Palette, id?: string) => !!id && !!palette.rockTypes?.some((type) => type.id === id);

/** `current` with one resource taken from `next`: the settings without an id, else the surface or rock type `id`. */
function replaceResource(current: Palette, next: Palette, surfaceId?: string): Palette {
  if (!surfaceId) {
    const { surfaces, transitions, rockTypes } = current;
    return { ...next, surfaces, transitions, rockTypes };
  }
  if (isRockType(current, surfaceId))
    return { ...current, rockTypes: current.rockTypes!.map((type) =>
      type.id === surfaceId ? next.rockTypes!.find((entry) => entry.id === surfaceId)! : type) };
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
  const rockType = palette.rockTypes?.find((type) => type.id === surfaceId);
  if (rockType) return rockType;
  const surface = palette.surfaces.find((entry) => entry.id === surfaceId);
  if (!surface) throw new Error(`Unknown terrain resource '${surfaceId}'.`);
  return { ...surface, transitions: palette.transitions.filter((edge) => edge.from === surfaceId)
    .map(({ into, width, roughness }) => ({ into, width, roughness })) };
}

interface TerrainState {
  palette: Palette | null;
  surfaces: Surface[];
  /** The rock types as last saved, for the content browser. */
  rockTypes: RockType[];
  loadError: string | null;
  histories: Record<string, History>;
  load: () => Promise<void>;
  sourcePath: (surfaceId: string) => string;
  edit: (surfaceId: string | undefined, update: (palette: Palette) => Palette, group?: symbol) => void;
  history: (direction: 'undo' | 'redo', surfaceId?: string) => void;
  save: (surfaceId?: string) => Promise<void>;
  saveAll: () => Promise<void>;
  /** Writes a copy of rock type `fromId` as a new rock type file, lists it in the palette and returns its id. */
  createRockType: (fromId: string) => Promise<string>;
  discard: (surfaceId?: string) => Promise<void>;
  reset: () => void;
}

export const useTerrainStore = create<TerrainState>((set, get) => {
  let session = 0;
  let loading: Promise<void> | undefined;
  let writing: Promise<void> | undefined;
  let saved: Palette | null = null;
  let references = new Map<string, string>();
  // The palette's rock type files by id, in the palette's order.
  let rockReferences = new Map<string, string>();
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
          const rockReference = id && rockReferences.get(id);
          if (rockReference) {
            checkRockType(data, rockReference);
            await saveReference(rockReference, data);
          } else if (id) await saveReference(references.get(id)!, data);
          else await writeManifest(data);
          if (opened !== session) return;
          const current = get().palette!;
          saved = replaceResource(saved!, source, id);
          if (same(resourceData(current, id), resourceData(palette, id)))
            set({ palette: replaceResource(current, source, id), surfaces: saved.surfaces, rockTypes: saved.rockTypes ?? [] });
          else if (id) set({ surfaces: saved.surfaces, rockTypes: saved.rockTypes ?? [] });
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

  /** Writes the palette file: `settings`, then the surface and rock type files it lists. */
  async function writeManifest(settings: object) {
    await fileSystem.saveJson('', terrainPaletteFilename, { ...settings, surfaces: [...references.values()],
      ...(rockReferences.size && { rockTypes: [...rockReferences.values()] }) });
  }

  return {
    palette: null, surfaces: [], rockTypes: [], loadError: null, histories: {},
    sourcePath: (surfaceId) => {
      const source = references.get(surfaceId) ?? rockReferences.get(surfaceId);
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
          if (!SURFACE_REFERENCE.test(reference))
            throw new Error(`Invalid terrain resource reference '${reference}'.`);
          const surface = await readReference(reference) as SurfaceFile | null;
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
          return checkRockType(await readReference(reference), reference);
        }));
        if (opened !== session) return;
        rockReferences = new Map(rockTypes.map((type, i) => [type.id, manifest.rockTypes![i]]));
        if ([...rockReferences.keys()].some((id) => references.has(id)) || rockReferences.size !== rockTypes.length)
          throw new Error('Terrain resource and rock type IDs must be unique.');
        if (manifest.cliffRockType && !rockReferences.has(manifest.cliffRockType))
          throw new Error(`The terrain palette draws cliffs as '${manifest.cliffRockType}', which it does not list.`);
        const palette = { ...manifest, surfaces, transitions, rockTypes };
        saved = palette;
        set({ palette, surfaces, rockTypes });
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
    saveAll: () => write([undefined, ...references.keys(), ...rockReferences.keys()]),
    createRockType: async (fromId) => {
      const opened = session;
      while (writing && opened === session) await writing.catch(() => undefined);
      const { palette } = get();
      if (opened !== session || !palette || !saved) throw new Error('The terrain palette is not loaded.');
      const from = palette.rockTypes?.find((type) => type.id === fromId);
      if (!from) throw new Error(`Unknown rock type '${fromId}'.`);
      const namespace = from.id.slice(0, from.id.indexOf(':'));
      // A copy lies beside the rock type it is made from.
      const source = rockReferences.get(from.id)!;
      const beside = (name: string) => `${source.slice(0, source.lastIndexOf('/') + 1)}${name}.rocktype.json`;
      const taken = (name: string) => rockReferences.has(`${namespace}:${name}`) || references.has(`${namespace}:${name}`)
        || [...rockReferences.values()].includes(beside(name));
      let name = 'new-rock';
      for (let n = 2; taken(name); n++) name = `new-rock-${n}`;
      const type: RockType = { ...from, id: `${namespace}:${name}`, name: 'New rock type' };
      const reference = beside(name);
      writing = (async () => {
        await saveReference(reference, type);
        rockReferences.set(type.id, reference);
        try {
          await writeManifest(resourceData(saved!));
        } catch (error) {
          rockReferences.delete(type.id);
          throw error;
        }
        if (opened !== session) return;
        saved = { ...saved!, rockTypes: [...(saved!.rockTypes ?? []), type] };
        const current = get().palette!;
        set({ palette: { ...current, rockTypes: [...(current.rockTypes ?? []), type] }, rockTypes: saved.rockTypes });
      })().finally(() => {
        if (opened === session) writing = undefined;
      });
      await writing;
      return type.id;
    },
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
      for (const id of [undefined, ...references.keys(), ...rockReferences.keys()]) {
        const unit = terrainSaveUnit(id);
        cancelPendingSaveUnit(unit);
        useSaveStore.getState().clearUnit(unit);
      }
      references = new Map();
      rockReferences = new Map();
      set({ palette: null, surfaces: [], rockTypes: [], loadError: null, histories: {} });
    },
  };
});

registerWorkspaceTabSaveOverride('terrain', {
  saveTab: (tab) => tab.document.kind === 'terrain' ? useTerrainStore.getState().save(tab.document.surfaceId) : Promise.resolve(),
  saveAll: () => useTerrainStore.getState().saveAll(),
  discardTab: (tab) => tab.document.kind === 'terrain' ? useTerrainStore.getState().discard(tab.document.surfaceId) : Promise.resolve(),
});
