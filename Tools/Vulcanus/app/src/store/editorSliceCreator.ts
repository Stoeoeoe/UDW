import type { StateCreator } from 'zustand';
import type { EditorStore } from './useEditorStore';

export type EditorSliceCreator<T> = StateCreator<
  EditorStore,
  [['zustand/immer', never], ['zustand/devtools', never]],
  [],
  T
>;
