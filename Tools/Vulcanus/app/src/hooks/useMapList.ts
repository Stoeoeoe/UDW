import { useStoreWithEqualityFn } from 'zustand/traditional';
import { useEditorStore } from '../store/useEditorStore';
import type { Map as GameMap } from '../types/schema';

/** What painting and placing on a map changes. */
const CONTENTS: ReadonlySet<string> = new Set<keyof GameMap>(['layers', 'relief', 'spatialPrimitives', 'entities']);

/** The project's maps for listing them: a new value only when a map's name or settings change, not its contents. */
export const useMapList = () => useStoreWithEqualityFn(useEditorStore, (state) => state.maps, sameMapList);

export function sameMapList(before: readonly GameMap[], after: readonly GameMap[]): boolean {
  return before.length === after.length && before.every((map, at) => sameSettings(map, after[at]));
}

function sameSettings(a: GameMap, b: GameMap): boolean {
  if (a === b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof GameMap>;
  return [...keys].every((key) => CONTENTS.has(key) || a[key] === b[key]);
}
