import React, { useEffect } from 'react';
import { Box, Flex, Text } from '@chakra-ui/react';
import { watchScriptingManifest } from './store/useScriptingManifestStore';
import { watchBuildingKits } from './store/watchBuildingKits';
import { TopBar } from './components/layout/TopBar';
import { AppShell } from './components/common/AppShell';
import { LandingScreen } from './components/startup/LandingScreen';
import { WorkspaceLoadingScreen } from './components/screens/common/WorkspaceLoadingScreen';
import { ContentBrowser } from './components/browser/ContentBrowser';
import { ContentBrowserButton } from './components/browser/ContentBrowserButton';
import { WorkspaceCommandPalette } from './components/navigation/WorkspaceCommandPalette';
import { NavigationButtons } from './components/navigation/NavigationButtons';
import { WorkspaceTabs } from './components/navigation/WorkspaceTabs';
import { ActiveWorkspaceDocument } from './components/workspace/WorkspaceDocumentViews';
import { useEditorStore, runEditorHistoryCommand } from './store/useEditorStore';
import { useContentBrowserStore } from './store/useContentBrowserStore';
import { useWorkspaceStore } from './store/useWorkspaceStore';
import { useWorkspaceInit, useBeforeUnloadGuard } from './hooks/useWorkspaceInit';
import { useCommandPalette } from './hooks/useCommandPalette';
import { useWorkspaceTabs } from './hooks/useWorkspaceTabs';
import { Panel, PanelGroup, type ImperativePanelHandle } from 'react-resizable-panels';
import { EditorResizeHandle } from './components/common/EditorWorkspaceShell';

import { getEditorResourceDocumentTabId } from './lib/editorResourceTypes';
import { ResourceCatalogProvider } from './hooks/ResourceCatalog';
import { ErrorBoundary } from './components/common/ErrorBoundary';

function App() {
  return (
    <ErrorBoundary label="Vulcanus">
      <ResourceCatalogProvider>
        <Workspace />
      </ResourceCatalogProvider>
    </ErrorBoundary>
  );
}

function Workspace() {
  useEffect(watchScriptingManifest, []);
  useEffect(watchBuildingKits, []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      const command =
        key === 'z' ? (event.shiftKey ? 'redo' : 'undo') : key === 'y' ? 'redo' : null;
      if (command && runEditorHistoryCommand(command, event.target)) event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      const browser = useContentBrowserStore.getState();
      if (event.code === 'Space') {
        event.preventDefault();
        event.stopPropagation();
        browser.setOpen(!browser.open);
        // Once it is shown.
        if (!browser.open) setTimeout(() => window.dispatchEvent(new CustomEvent('focusContentSearch')));
      } else if (event.key.toLowerCase() === 'b') {
        event.preventDefault();
        const { tabs, activeTabId } = useWorkspaceStore.getState();
        const key = getEditorResourceDocumentTabId(tabs.find((tab) => tab.id === activeTabId)?.document);
        if (key) browser.reveal(key);
      }
    };
    // Before the map editor, where a plain B picks the brush.
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, []);
  const project = useEditorStore((state) => state.project);
  const resourcesLoaded = useEditorStore((state) => state.resourcesLoaded);
  const resourceLoadingLabel = useEditorStore((state) => state.resourceLoadingLabel);
  const resourceLoadingProgress = useEditorStore((state) => state.resourceLoadingProgress);
  const resourceLoadingError = useEditorStore((state) => state.resourceLoadingError);
  const closeProject = useEditorStore((state) => state.closeProject);
  const mapFullscreen = useEditorStore((state) => state.mapFullscreen);

  const browserOpen = useContentBrowserStore((state) => state.open);
  const setBrowserOpen = useContentBrowserStore((state) => state.setOpen);
  const browserPanel = React.useRef<ImperativePanelHandle>(null);

  useWorkspaceInit();
  useBeforeUnloadGuard();

  const {
    tabs,
    activeTabId,
    activeTab,
    activateTab,
    pinTab,
    reorderTabs,
    handleOpenDocument,
    handleCloseTab,
  } = useWorkspaceTabs();

  const {
    isOpen: isCommandPaletteOpen,
    query: commandPaletteQuery,
    filter: commandPaletteFilter,
    results: commandPaletteResults,
    selectedIndex: commandPaletteSelectedIndex,
    close: closeCommandPalette,
    setQuery: setCommandPaletteQuery,
    setFilter: setCommandPaletteFilter,
    setSelectedIndex: setCommandPaletteSelectedIndex,
    openResult: handleOpenPaletteResult,
  } = useCommandPalette();

  const isMapFullscreen = mapFullscreen && activeTab?.document.kind === 'location';
  // Stable, so the memoized tabs skip App renders that don't concern them.
  const closeTab = React.useCallback((tabId: string) => void handleCloseTab(tabId), [handleCloseTab]);

  // Opening keeps the height it had; dragging the panel shut or open also gets here.
  React.useEffect(() => {
    if (browserOpen) browserPanel.current?.expand();
    else browserPanel.current?.collapse();
  }, [browserOpen, resourcesLoaded, isMapFullscreen]);

  // Kept while nothing in it changes, so the memoized top bar is too.
  const openDocuments = React.useMemo(() => (
    <>
      <NavigationButtons />
      <WorkspaceTabs
        tabs={tabs}
        activeTabId={activeTabId}
        onActivate={activateTab}
        onPin={pinTab}
        onReorder={reorderTabs}
        onClose={closeTab}
      />
    </>
  ), [tabs, activeTabId, activateTab, pinTab, reorderTabs, closeTab]);

  if (!project) {
    return <LandingScreen />;
  }

  if (!resourcesLoaded) {
    return (
      <AppShell
        topBar={<TopBar />}
        workspace={
          <WorkspaceLoadingScreen
            projectName={project.name}
            label={resourceLoadingLabel}
            progress={resourceLoadingProgress}
            error={resourceLoadingError}
            onClose={closeProject}
          />
        }
        status={<Text>{resourceLoadingLabel ?? 'Loading project resources...'}</Text>}
      />
    );
  }

  return (
    <>
      <AppShell
        topBar={<TopBar>{!isMapFullscreen && openDocuments}</TopBar>}
        workspace={
          isMapFullscreen ? (
            <Box h="full" overflow="hidden">
              <ActiveWorkspaceDocument tab={activeTab} />
            </Box>
          ) : (
            <PanelGroup direction="vertical" autoSaveId="workspace-content" style={{ height: '100%' }}>
              <Panel id="editor" order={1} minSize={20}>
                <Flex h="full" overflow="hidden" minW={0} direction="column">
                  <ActiveWorkspaceDocument tab={activeTab} />
                </Flex>
              </Panel>
              <EditorResizeHandle direction="vertical" />
              <Panel
                ref={browserPanel}
                id="content"
                order={2}
                defaultSize={28}
                minSize={15}
                collapsible
                onCollapse={() => setBrowserOpen(false)}
                onExpand={() => setBrowserOpen(true)}
              >
                {browserOpen && <ContentBrowser onOpenDocument={handleOpenDocument} />}
              </Panel>
            </PanelGroup>
          )
        }
        status={!isMapFullscreen && !browserOpen && <ContentBrowserButton />}
      />
      <WorkspaceCommandPalette
        isOpen={isCommandPaletteOpen}
        query={commandPaletteQuery}
        filter={commandPaletteFilter}
        results={commandPaletteResults}
        selectedIndex={commandPaletteSelectedIndex}
        onClose={closeCommandPalette}
        onQueryChange={setCommandPaletteQuery}
        onFilterChange={setCommandPaletteFilter}
        onSelectedIndexChange={setCommandPaletteSelectedIndex}
        onOpenResult={handleOpenPaletteResult}
      />
    </>
  );
}

export default App;
