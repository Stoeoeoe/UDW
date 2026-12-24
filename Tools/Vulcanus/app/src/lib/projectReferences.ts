import { useEditorStore } from '../store/useEditorStore';
import { useTerrainStore } from '../store/useTerrainStore';
import { allReferences } from './resourceReferences';

/** Every link between the project's resources as they are now. Collect them when asked for, not on every edit. */
export function projectReferences() {
  const { tilesets, dialogues, ...editor } = useEditorStore.getState();
  return allReferences({
    ...editor,
    tilesets: Array.from(tilesets.values()),
    dialogues: Array.from(dialogues.values()),
    terrainSurfaces: useTerrainStore.getState().surfaces,
  });
}
