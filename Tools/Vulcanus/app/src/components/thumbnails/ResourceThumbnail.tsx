import { useCallback } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useEditorStore } from '../../store/useEditorStore';
import { useResolvedKitsStore } from '../../store/useResolvedKitsStore';
import type { EditorResourceTypeId } from '../../types/editorResource';
import { LazyThumbnail } from '../common/LazyThumbnail';
import { documentPresentation } from '../workspace/documentPresentation';
import { describeThumbnail, lastThumbnail, loadResourceThumbnail } from './resourceThumbnails';

/**
 * Any resource's picture in a square of `size` pixels, or its type's icon if it has none. How a type is drawn belongs
 * in `resourceThumbnails.ts`.
 */
export function ResourceThumbnail({ type, id, size }: { type: EditorResourceTypeId; id: string; size: number }) {
  const kits = useResolvedKitsStore((state) => state.kits);
  const dependencies = useEditorStore(useShallow((editor) => describeThumbnail(type, id, { editor, kits })?.dependencies));
  const load = useCallback(
    async (signal: AbortSignal) => dependencies && loadResourceThumbnail(type, id, signal),
    [type, id, dependencies],
  );
  return <LazyThumbnail key={`${type}:${id}`} load={load} initial={lastThumbnail(type, id)} icon={documentPresentation[type].icon}
    w={`${size}px`} h={`${size}px`} />;
}
