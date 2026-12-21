import type { WorkspaceDocument } from '../types/workspace';
import { kitDocumentChanged } from '../lib/buildings/kitParts';
import { useSaveStore } from '../lib/saveManager';
import { useEditorStore, type EditorStore } from '../store/useEditorStore';
import { getDocumentSaveUnitId } from '../store/useWorkspaceStore';

type Document<K extends WorkspaceDocument['kind']> = Extract<WorkspaceDocument, { kind: K }>;
type ChangeSelectors = {
  [K in WorkspaceDocument['kind']]?: {
    subresource?: true;
    changed: (document: Document<K>, state: EditorStore) => boolean;
  };
};

// A subresource shares its owner's save unit but supplies its own comparison to the saved data.
const changeSelectors: ChangeSelectors = {
  'building-kit': { changed: kitDocumentChanged },
  'kit-part': { subresource: true, changed: kitDocumentChanged },
};

function documentChanged<K extends WorkspaceDocument['kind']>(
  document: WorkspaceDocument & { kind: K },
  state: EditorStore,
  scope: 'tree' | 'tab',
) {
  const selector = changeSelectors[document.kind];
  // The owner's Explorer row represents the whole file, even when its subresources are collapsed.
  if (!selector || (scope === 'tree' && !selector.subresource)) return;
  // The selector and the document are paired by the same discriminator.
  return selector.changed(document as Document<K>, state);
}

export function useWorkspaceDirty(
  document: WorkspaceDocument | undefined,
  scope: 'tree' | 'tab',
) {
  const unit = document && getDocumentSaveUnitId(document);
  const unitDirty = useSaveStore((state) => Boolean(unit && state.saveUnits[unit]?.dirty));
  const changed = useEditorStore((state) => {
    if (!unitDirty || !document) return;
    return documentChanged(document, state, scope);
  });
  return unitDirty && (changed ?? true);
}
