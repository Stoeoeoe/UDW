import { create } from 'zustand';

export type HistoryCommand = 'undo' | 'redo';

interface DocumentDraftHistory {
  tabId: string;
  canUndo: boolean;
  canRedo: boolean;
  run: (command: HistoryCommand) => void;
}

/** The mounted editor's unapplied edits take precedence over its saved resource history. */
export const useDocumentDraftHistory = create<{ draft: DocumentDraftHistory | null }>(() => ({ draft: null }));
