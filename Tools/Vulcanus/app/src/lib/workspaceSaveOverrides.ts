import type { WorkspaceDocument, WorkspaceTab } from '../types/workspace';

/**
 * How a kind of workspace document saves, discards or saves everything, for documents whose editor owns its save.
 * Kept apart from workspaceSaveActions, with no imports of its own, so stores can register while the modules that save
 * are still loading.
 */
export type WorkspaceSaveOverride = {
  saveTab?: (tab: WorkspaceTab) => Promise<void>;
  saveAll?: () => Promise<void>;
  discardTab?: (tab: WorkspaceTab) => Promise<void>;
};

export const workspaceSaveOverrides = new Map<WorkspaceDocument['kind'], WorkspaceSaveOverride>();

export function registerWorkspaceTabSaveOverride(
  kind: WorkspaceDocument['kind'],
  override: WorkspaceSaveOverride,
): () => void {
  workspaceSaveOverrides.set(kind, override);
  return () => {
    if (workspaceSaveOverrides.get(kind) === override) {
      workspaceSaveOverrides.delete(kind);
    }
  };
}
