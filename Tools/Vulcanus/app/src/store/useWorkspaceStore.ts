import { create } from 'zustand';
import {
  getEditorResourceDocumentTabId,
  getEditorResourceSaveUnitId,
  getEditorResourceTypeFromDocument,
} from '../lib/editorResourceTypes';
import { useSaveStore } from '../lib/saveManager';
import {
  LocationTabSession,
  TilesetTabSession,
  WorkspaceDocument,
  WorkspaceTab,
} from '../types/workspace';
import { kitPartTabId } from '../lib/buildings/kitParts';
import { forgetRememberedState } from '../hooks/useRememberedState';

const HISTORY_LIMIT = 100;

interface WorkspaceStore {
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  recentResourceKeys: string[];
  favoriteResourceKeys: string[];
  locationSessions: Record<string, LocationTabSession>;
  tilesetSessions: Record<string, TilesetTabSession>;
  autosaveEnabled: boolean;
  /** The documents visited since the project opened, oldest first, and where in them the user is. */
  history: WorkspaceDocument[];
  historyIndex: number;

  openDocument: (
    document: WorkspaceDocument,
    options?: {
      preview?: boolean;
      pin?: boolean;
    },
  ) => WorkspaceTab;
  /** Follows a link: goes to the document's tab, or opens it in the preview tab. */
  openLink: (document: WorkspaceDocument) => void;
  visitHistory: (index: number) => void;
  activateTab: (tabId: string | null) => void;
  closeTab: (tabId: string) => void;
  closeOtherTabs: (tabId: string) => void;
  pinTab: (tabId: string) => void;
  reorderTabs: (draggedTabId: string, targetTabId: string) => void;
  restoreWorkspace: (state: {
    tabs: WorkspaceTab[];
    activeTabId: string | null;
  }) => void;
  markRecentResource: (resourceKey: string) => void;
  toggleFavoriteResource: (resourceKey: string) => void;
  restoreNavigation: (state: {
    favoriteResourceKeys: string[];
    recentResourceKeys: string[];
  }) => void;
  setLocationSession: (tabId: string, session: LocationTabSession) => void;
  setTilesetSession: (tabId: string, session: TilesetTabSession) => void;
  setAutosaveEnabled: (enabled: boolean) => void;
  resetWorkspace: () => void;
}

export function getWorkspaceTabId(document: WorkspaceDocument): string {
  const resourceTabId = getEditorResourceDocumentTabId(document);
  if (resourceTabId) {
    return resourceTabId;
  }

  switch (document.kind) {
    case 'settings':
      return 'settings';
    case 'configuration':
      return 'config';
    case 'entities':
    case 'characters':
    case 'items':
    case 'cutscenes':
    case 'dialogues':
    case 'scripting':
    case 'data':
    case 'island-planning':
    case 'kit-global':
      return document.kind;
    case 'terrain':
      return document.saveUnitId;
    case 'kit-part':
      return kitPartTabId(document.kitId, document.part);
    default:
      return 'tab';
  }
}

export function getDocumentSaveUnitId(document: WorkspaceDocument): string {
  const type = getEditorResourceTypeFromDocument(document);
  const tabId = getEditorResourceDocumentTabId(document);
  if (type && tabId) {
    return getEditorResourceSaveUnitId(type, tabId.slice(type.length + 1));
  }
  return document.saveUnitId;
}

function normalizeDocument(document: WorkspaceDocument): WorkspaceDocument {
  if (getEditorResourceTypeFromDocument(document)) {
    return {
      ...document,
      saveUnitId: getDocumentSaveUnitId(document),
    } as WorkspaceDocument;
  }

  return document;
}

export function supportsPreviewTab(document: WorkspaceDocument): boolean {
  void document;
  return true;
}

function removeTabSessions(
  locationSessions: Record<string, LocationTabSession>,
  tilesetSessions: Record<string, TilesetTabSession>,
  tabId: string,
): {
  locationSessions: Record<string, LocationTabSession>;
  tilesetSessions: Record<string, TilesetTabSession>;
} {
  const nextLocationSessions = { ...locationSessions };
  const nextTilesetSessions = { ...tilesetSessions };
  delete nextLocationSessions[tabId];
  delete nextTilesetSessions[tabId];
  return {
    locationSessions: nextLocationSessions,
    tilesetSessions: nextTilesetSessions,
  };
}

function readAutosavePreference(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem('vulcanus.autosaveEnabled') === 'true';
  } catch {
    return false;
  }
}

function persistAutosavePreference(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem('vulcanus.autosaveEnabled', enabled ? 'true' : 'false');
  } catch {
    // Ignore local storage failures.
  }
}

function isPreviewTabDirty(tab: WorkspaceTab): boolean {
  return Boolean(useSaveStore.getState().saveUnits[getDocumentSaveUnitId(tab.document)]?.dirty);
}

export const useWorkspaceStore = create<WorkspaceStore>((set, get) => ({
  tabs: [],
  activeTabId: null,
  recentResourceKeys: [],
  favoriteResourceKeys: [],
  locationSessions: {},
  tilesetSessions: {},
  autosaveEnabled: readAutosavePreference(),
  history: [],
  historyIndex: -1,

  openDocument: (document, options) => {
    const normalizedDocument = normalizeDocument(document);
    const previewRequested = Boolean(options?.preview) && supportsPreviewTab(document);
    const tabId = getWorkspaceTabId(normalizedDocument);
    const existing = get().tabs.find((tab) => tab.id === tabId);

    if (previewRequested) {
      const nextTab = existing
        ? {
            ...existing,
            document: normalizedDocument,
            isPreview: existing.isPreview,
          }
        : ({
            id: tabId,
            document: normalizedDocument,
            isPreview: true,
          } satisfies WorkspaceTab);

      set((state) => {
        const previewTab = state.tabs.find((entry) => entry.isPreview);

        if (existing) {
          if (!previewTab || previewTab.id === existing.id) {
            return {
              tabs: state.tabs.map((tab) => (tab.id === tabId ? nextTab : tab)),
              activeTabId: existing.id,
            };
          }

          if (isPreviewTabDirty(previewTab)) {
            return {
              tabs: state.tabs.map((entry) =>
                entry.id === previewTab.id ? { ...entry, isPreview: false } : entry,
              ),
              activeTabId: existing.id,
            };
          }

          const { locationSessions, tilesetSessions } = removeTabSessions(
            state.locationSessions,
            state.tilesetSessions,
            previewTab.id,
          );

          return {
            tabs: state.tabs
              .filter((entry) => entry.id !== previewTab.id)
              .map((entry) => (entry.id === tabId ? nextTab : entry)),
            activeTabId: existing.id,
            locationSessions,
            tilesetSessions,
          };
        }

        if (!previewTab) {
          return {
            tabs: [...state.tabs, nextTab],
            activeTabId: nextTab.id,
          };
        }

        if (isPreviewTabDirty(previewTab)) {
          return {
            tabs: [
              ...state.tabs.map((entry) =>
                entry.id === previewTab.id ? { ...entry, isPreview: false } : entry,
              ),
              nextTab,
            ],
            activeTabId: nextTab.id,
          };
        }

        const { locationSessions, tilesetSessions } = removeTabSessions(
          state.locationSessions,
          state.tilesetSessions,
          previewTab.id,
        );

        return {
          tabs: state.tabs.map((entry) => (entry.id === previewTab.id ? nextTab : entry)),
          activeTabId: nextTab.id,
          locationSessions,
          tilesetSessions,
        };
      });

      return nextTab;
    }

    if (existing) {
      const nextTab = {
        ...existing,
        document: normalizedDocument,
        isPreview: options?.pin ? false : existing.isPreview,
      };
      set((state) => ({
        tabs: state.tabs.map((tab) => (tab.id === tabId ? nextTab : tab)),
        activeTabId: existing.id,
      }));
      return nextTab;
    }

    const tab: WorkspaceTab = {
      id: tabId,
      document: normalizedDocument,
      isPreview: previewRequested,
    };

    set((state) => {
      return {
        tabs: [...state.tabs, tab],
        activeTabId: tab.id,
      };
    });

    return tab;
  },

  openLink: (document) => {
    const tabId = getWorkspaceTabId(document);
    if (get().tabs.some((tab) => tab.id === tabId)) get().activateTab(tabId);
    else get().openDocument(document, { preview: true });
  },

  visitHistory: (index) => {
    // Moving first keeps the visit itself out of the history.
    set({ historyIndex: index });
    get().openLink(get().history[index]);
  },

  activateTab: (tabId) => set({ activeTabId: tabId }),

  closeTab: (tabId) =>
    set((state) => {
      const nextTabs = state.tabs.filter((tab) => tab.id !== tabId);
      const nextActiveId =
        state.activeTabId === tabId
          ? (nextTabs[nextTabs.length - 1]?.id ?? null)
          : state.activeTabId;
      const nextLocationSessions = { ...state.locationSessions };
      const nextTilesetSessions = { ...state.tilesetSessions };
      delete nextLocationSessions[tabId];
      delete nextTilesetSessions[tabId];

      return {
        tabs: nextTabs,
        activeTabId: nextActiveId,
        locationSessions: nextLocationSessions,
        tilesetSessions: nextTilesetSessions,
      };
    }),

  closeOtherTabs: (tabId) =>
    set((state) => {
      const keep = state.tabs.find((tab) => tab.id === tabId);
      if (!keep) return state;
      const nextLocationSessions = state.locationSessions[tabId]
        ? { [tabId]: state.locationSessions[tabId] }
        : {};
      const nextTilesetSessions = state.tilesetSessions[tabId]
        ? { [tabId]: state.tilesetSessions[tabId] }
        : {};

      return {
        tabs: [keep],
        activeTabId: tabId,
        locationSessions: nextLocationSessions,
        tilesetSessions: nextTilesetSessions,
      };
    }),

  pinTab: (tabId) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => (tab.id === tabId ? { ...tab, isPreview: false } : tab)),
    })),

  reorderTabs: (draggedTabId, targetTabId) =>
    set((state) => {
      if (draggedTabId === targetTabId) return state;
      const draggedIndex = state.tabs.findIndex((tab) => tab.id === draggedTabId);
      const targetIndex = state.tabs.findIndex((tab) => tab.id === targetTabId);
      if (draggedIndex === -1 || targetIndex === -1) return state;

      const nextTabs = state.tabs.slice();
      const [draggedTab] = nextTabs.splice(draggedIndex, 1);
      nextTabs.splice(targetIndex, 0, draggedTab);

      return {
        tabs: nextTabs,
      };
    }),

  restoreWorkspace: ({ tabs, activeTabId }) =>
    set(() => ({
      tabs: tabs.map((tab) => ({
        ...tab,
        isPreview: false,
        document: normalizeDocument(tab.document),
      })),
      activeTabId: tabs.some((tab) => tab.id === activeTabId) ? activeTabId : (tabs[0]?.id ?? null),
      locationSessions: {},
      tilesetSessions: {},
    })),

  markRecentResource: (resourceKey) =>
    set((state) => ({
      recentResourceKeys: [
        resourceKey,
        ...state.recentResourceKeys.filter((entry) => entry !== resourceKey),
      ].slice(0, 8),
    })),

  toggleFavoriteResource: (resourceKey) =>
    set((state) => ({
      favoriteResourceKeys: state.favoriteResourceKeys.includes(resourceKey)
        ? state.favoriteResourceKeys.filter((entry) => entry !== resourceKey)
        : [...state.favoriteResourceKeys, resourceKey],
    })),

  restoreNavigation: ({ favoriteResourceKeys, recentResourceKeys }) =>
    set({ favoriteResourceKeys, recentResourceKeys }),

  setLocationSession: (tabId, session) =>
    set((state) => ({
      locationSessions: {
        ...state.locationSessions,
        [tabId]: session,
      },
    })),

  setTilesetSession: (tabId, session) =>
    set((state) => ({
      tilesetSessions: {
        ...state.tilesetSessions,
        [tabId]: session,
      },
    })),

  setAutosaveEnabled: (enabled) => {
    persistAutosavePreference(enabled);
    set({ autosaveEnabled: enabled });
  },

  resetWorkspace: () => {
    forgetRememberedState();
    set({
      tabs: [],
      activeTabId: null,
      recentResourceKeys: [],
      favoriteResourceKeys: [],
      locationSessions: {},
      tilesetSessions: {},
      history: [],
      historyIndex: -1,
    });
  },
}));

// Every way of changing tabs is a visit.
useWorkspaceStore.subscribe((state, previous) => {
  if (state.activeTabId === previous.activeTabId) return;
  const document = state.tabs.find((tab) => tab.id === state.activeTabId)?.document;
  if (!document) return;
  const current = state.history[state.historyIndex];
  if (current && getWorkspaceTabId(current) === state.activeTabId) return;
  const history = [...state.history.slice(0, state.historyIndex + 1), document].slice(-HISTORY_LIMIT);
  useWorkspaceStore.setState({ history, historyIndex: history.length - 1 });
});
