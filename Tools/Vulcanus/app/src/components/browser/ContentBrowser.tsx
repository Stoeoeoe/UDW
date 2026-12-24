import React from 'react';
import {
  AlertDialog, AlertDialogBody, AlertDialogContent, AlertDialogFooter, AlertDialogHeader, AlertDialogOverlay, Box, Button, Flex,
  HStack, Icon, IconButton, Input, InputGroup, InputLeftElement, InputRightElement, Text, useToast,
} from '@chakra-ui/react';
import { FiChevronDown, FiChevronRight, FiPlus, FiSearch, FiX } from 'react-icons/fi';
import { useResourceCatalog, type ProjectResource } from '../../hooks/ResourceCatalog';
import {
  findFolder, folderName, folderNameProblem, folderTree, joinFolder, parentFolder, parentFolders,
} from '../../lib/contentFolders';
import {
  canDeleteEditorResourceDocument, canEditMetadataForResourceDocument, canRenameEditorResourceDocument,
  canRevealEditorResourceDocument, deleteEditorResourceDocument, editorResourceDeleteRefusal, editorResourceTypes,
  getEditorResourceFileExplorerPath, getEditorResourceType, renameEditorResourceDocument,
} from '../../lib/editorResourceTypes';
import { fileSystem } from '../../lib/fileSystem';
import { folderKey, folderOfKey, moveInto, renameFolder, tagChange } from '../../lib/projectContent';
import { FAVORITES, RECENT, useContentBrowserStore } from '../../store/useContentBrowserStore';
import { useEditorStore } from '../../store/useEditorStore';
import { useResourceInfoStore } from '../../store/useResourceInfoStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { editorResourceTypeIds, type EditorResourceTypeId } from '../../types/editorResource';
import type { WorkspaceDocument } from '../../types/workspace';
import { WorkspaceCreateDialog, type CreateDialogState } from '../navigation/WorkspaceCreateDialog';
import { WorkspaceEditDialog, type EditDialogState } from '../navigation/WorkspaceEditDialog';
import { ContentMenu, type ContentMenuItem, type ContentMenuState } from './ContentMenu';
import { FOLDER_WIDTH, FolderTile, ResourceTile, TILE_WIDTH } from './ContentTile';
import { DetailsPanel } from './DetailsPanel';
import { FilterMenu } from './FilterMenu';
import { FolderTree } from './FolderTree';
import { dropStyle, useContentDrop } from './contentDrag';

const creatableTypes = editorResourceTypeIds.filter((type) => editorResourceTypes[type].canCreate)
  .sort((a, b) => editorResourceTypes[a].label.localeCompare(editorResourceTypes[b].label));

const countBy = <T extends string>(values: T[]) => {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
};

/** Every word of the search is in the resource's name, ID, type or tags. */
const matches = (resource: ProjectResource, words: string[]) => {
  const text = [resource.label, resource.id, resource.typeLabel, ...resource.tags].join(' ').toLowerCase();
  return words.every((word) => text.includes(word));
};

export interface ContentBrowserProps {
  onOpenDocument: (document: WorkspaceDocument, options?: { pin?: boolean }) => void;
}

/** The project's content by folder: finding, opening, creating, moving and tagging it. */
export const ContentBrowser = React.memo(function ContentBrowser({ onOpenDocument }: ContentBrowserProps) {
  const toast = useToast();
  const { resources, resourceMap } = useResourceCatalog();
  const keptFolders = useResourceInfoStore((state) => state.keptFolders);
  const tagDefinitions = useEditorStore((state) => state.tagDefinitions);
  const favorites = useWorkspaceStore((state) => state.favoriteResourceKeys);
  const recent = useWorkspaceStore((state) => state.recentResourceKeys);
  const toggleFavorite = useWorkspaceStore((state) => state.toggleFavoriteResource);
  const { folder: wantedFolder, query, types, tags, selection, revealed, openFolder, search, select, run, history, setOpen } =
    useContentBrowserStore();
  const [menu, setMenu] = React.useState<ContentMenuState | null>(null);
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState<CreateDialogState>(null);
  const [editing, setEditing] = React.useState<EditDialogState>(null);
  const [deleting, setDeleting] = React.useState<string[] | null>(null);
  const grid = React.useRef<HTMLDivElement>(null);
  const searchField = React.useRef<HTMLInputElement>(null);
  /** Where a Shift+click selects from. */
  const anchor = React.useRef<string | null>(null);

  const tree = React.useMemo(() => folderTree(resources.map(({ folder }) => folder), keptFolders), [resources, keptFolders]);
  const isList = wantedFolder === FAVORITES || wantedFolder === RECENT;
  // The shown folder may be gone, for example after another project was opened.
  const shownFolder = isList ? undefined : findFolder(tree, wantedFolder) ?? tree;
  const folder = shownFolder?.path ?? '';
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const searching = words.length > 0 || types.length > 0 || tags.length > 0;

  const shownResources = React.useMemo(() => {
    const byName = (list: ProjectResource[]) => list.sort((a, b) => a.label.localeCompare(b.label));
    if (searching)
      return byName(resources.filter((resource) => (!types.length || types.includes(resource.type)) &&
        tags.every((tag) => resource.tags.includes(tag)) && matches(resource, words)));
    const listed = (keys: string[]) => keys.map((key) => resourceMap.get(key)).filter((entry): entry is ProjectResource => Boolean(entry));
    if (wantedFolder === FAVORITES) return byName(listed(favorites));
    if (wantedFolder === RECENT) return listed(recent);
    return byName(resources.filter((resource) => resource.folder === folder));
    // `words` and `searching` follow from the query and filters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resources, resourceMap, query, types, tags, wantedFolder, folder, favorites, recent]);
  const shownFolders = searching ? [] : shownFolder?.children ?? [];
  const items = [...shownFolders.map(({ path }) => folderKey(path)), ...shownResources.map(({ key }) => key)];
  const selected = selection.filter((key) => items.includes(key));
  const selectedResources = selected.map((key) => resourceMap.get(key)).filter((entry): entry is ProjectResource => Boolean(entry));

  const typeOptions = React.useMemo(() => {
    const counts = countBy(resources.map(({ type }) => type));
    return editorResourceTypeIds.filter((type) => counts.has(type))
      .map((type) => ({ value: type, label: getEditorResourceType(type).collectionLabel, count: counts.get(type)! }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [resources]);
  const tagOptions = React.useMemo(() => [...countBy(resources.flatMap((resource) => resource.tags))]
    .map(([value, count]) => ({ value, label: value, count })).sort((a, b) => a.label.localeCompare(b.label)), [resources]);
  const suggestions = React.useMemo(() => [...new Set([...tagOptions.map(({ value }) => value), ...tagDefinitions.map(({ id }) => id)])].sort(),
    [tagOptions, tagDefinitions]);

  React.useEffect(() => {
    const focusSearch = () => searchField.current?.focus();
    window.addEventListener('focusContentSearch', focusSearch);
    return () => window.removeEventListener('focusContentSearch', focusSearch);
  }, []);

  React.useEffect(() => {
    if (!revealed) return;
    const tile = grid.current?.querySelector(`[data-item="${CSS.escape(revealed)}"]`);
    if (!tile) return;
    useContentBrowserStore.setState({ revealed: null });
    tile.scrollIntoView({ block: 'nearest' });
    tile.animate([{ backgroundColor: 'rgba(99, 179, 237, 0.55)' }, {}], { duration: 900 });
  });

  /** Runs a change and says what went wrong, if something did. */
  const attempt = async (title: string, change: () => Promise<unknown> | undefined) => {
    try {
      await change();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast({ title, description: message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), status: 'error', isClosable: true });
    }
  };

  const drop = (keys: string[], target: string) => attempt('Could not move', async () => {
    const operation = moveInto(keys, target);
    if (operation) await run(operation);
  });

  const createFolder = (parent: string) => attempt('Could not create the folder', async () => {
    const taken = new Set((findFolder(tree, parent) ?? tree).children.map(({ name }) => name.toLowerCase()));
    let name = 'New folder';
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `New folder ${n}`;
    const path = joinFolder(parent, name);
    await fileSystem.createFolder(path);
    if (searching || isList || parent !== folder) openFolder(parent);
    select([folderKey(path)]);
    setRenaming(folderKey(path));
  });

  const rename = (key: string, name: string | undefined) => {
    setRenaming(null);
    grid.current?.focus();
    if (!name) return;
    const path = folderOfKey(key);
    void attempt('Could not rename', async () => {
      if (path === undefined) return renameEditorResourceDocument(resourceMap.get(key)!.document, name);
      const problem = folderNameProblem(name);
      if (problem) throw new Error(problem);
      await run(renameFolder(path, name));
      select([folderKey(joinFolder(parentFolder(path), name))]);
    });
  };

  const canRename = (key: string) =>
    folderOfKey(key) !== undefined || canRenameEditorResourceDocument(resourceMap.get(key)?.document);
  const canDelete = (key: string) =>
    folderOfKey(key) !== undefined || canDeleteEditorResourceDocument(resourceMap.get(key)?.document);

  const open = (keys: string[]) => {
    const path = keys.length === 1 ? folderOfKey(keys[0]) : undefined;
    if (path !== undefined) openFolder(path);
    else for (const key of keys) {
      const resource = resourceMap.get(key);
      if (resource) onOpenDocument(resource.document, { pin: true });
    }
  };

  const clickItem = (key: string, event: React.MouseEvent) => {
    event.stopPropagation();
    if (event.shiftKey && anchor.current && items.includes(anchor.current)) {
      const [from, to] = [items.indexOf(anchor.current), items.indexOf(key)].sort((a, b) => a - b);
      select(items.slice(from, to + 1));
      return;
    }
    anchor.current = key;
    if (event.ctrlKey || event.metaKey) select(selected.includes(key) ? selected.filter((entry) => entry !== key) : [...selected, key]);
    else select([key]);
  };

  const showMenu = (event: React.MouseEvent, entries: ContentMenuItem[]) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ x: event.clientX, y: event.clientY, items: entries });
  };

  const createItems = (target: string): ContentMenuItem[] => [
    { label: 'Folder', run: () => void createFolder(target) },
    'divider',
    ...creatableTypes.map((type) => ({ label: getEditorResourceType(type).label, run: () => setCreating({ kind: type, folderPath: target }) })),
  ];

  const folderMenu = (event: React.MouseEvent, path: string) => showMenu(event, [
    { label: 'Open', run: () => openFolder(path) },
    { label: 'New folder inside', run: () => void createFolder(path) },
    ...(path ? ['divider' as const,
      { label: 'Rename', run: () => {
        openFolder(parentFolder(path));
        select([folderKey(path)]);
        setRenaming(folderKey(path));
      } },
      { label: 'Delete', danger: true, run: () => setDeleting([folderKey(path)]) }] : []),
  ]);

  const itemMenu = (event: React.MouseEvent, key: string) => {
    const keys = selected.includes(key) ? selected : [key];
    if (keys.length === 1) select(keys);
    const path = folderOfKey(key);
    if (path !== undefined && keys.length === 1) return folderMenu(event, path);
    const resource = keys.length === 1 ? resourceMap.get(key) : undefined;
    showMenu(event, [
      { label: 'Open', run: () => open(keys) },
      ...(resource ? [
        ...(canRename(key) ? [{ label: 'Rename', run: () => setRenaming(key) }] : []),
        ...(canEditMetadataForResourceDocument(resource.document)
          ? [{ label: 'Edit properties…', run: () => setEditing({ document: resource.document }) }] : []),
        { label: favorites.includes(key) ? 'Remove from favorites' : 'Add to favorites', run: () => toggleFavorite(key) },
        ...(searching || isList ? [{ label: 'Show in folder', run: () => useContentBrowserStore.getState().reveal(key) }] : []),
        'divider' as const,
        ...(canRevealEditorResourceDocument(resource.document) ? [{ label: 'Show in File Explorer', run: () => void attempt('Could not show the file', () =>
          window.ipcRenderer.invoke('app:reveal-in-explorer', { projectPath: useEditorStore.getState().projectPath,
            relativePath: getEditorResourceFileExplorerPath(resource.document) })) }] : []),
        { label: 'Copy ID', run: () => void navigator.clipboard.writeText(resource.id) },
      ] : []),
      ...(keys.every(canDelete) ? ['divider' as const, { label: 'Delete', danger: true, run: () => setDeleting(keys) }] : []),
    ]);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const control = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (control && (key === 'z' || key === 'y')) {
      event.preventDefault();
      event.stopPropagation();
      const direction = key === 'y' || event.shiftKey ? 'redo' : 'undo';
      void attempt(`Could not ${direction}`, () => history(direction));
      return;
    }
    if (control && key !== 'a') return;
    // The keys below mean something else to the editor above.
    event.stopPropagation();
    if (key.startsWith('arrow')) {
      event.preventDefault();
      const from = items.indexOf(selected.at(-1) ?? '');
      const next = from < 0 ? items[0]
        : key === 'arrowleft' ? items[from - 1]
        : key === 'arrowright' ? items[from + 1]
        : itemInNextRow(grid.current!, items[from], key === 'arrowup' ? -1 : 1);
      if (!next) return;
      anchor.current = next;
      select([next]);
      grid.current?.querySelector(`[data-item="${CSS.escape(next)}"]`)?.scrollIntoView({ block: 'nearest' });
    } else if (key === 'a' && control) {
      event.preventDefault();
      select(items);
    } else if (key === 'enter') open(selected);
    else if (key === 'f2' && selected.length === 1 && canRename(selected[0])) setRenaming(selected[0]);
    else if (key === 'delete' && selected.length && selected.every(canDelete)) setDeleting(selected);
    else if (key === 'backspace' && !searching && folder) openFolder(parentFolder(folder));
    else if (key === 'escape') select([]);
  };

  const tileProps = (key: string) => ({
    itemKey: key,
    selected: selected.includes(key),
    renaming: renaming === key,
    dragged: () => {
      if (selected.includes(key)) return selected;
      select([key]);
      return [key];
    },
    onSelect: (event: React.MouseEvent) => clickItem(key, event),
    onOpen: () => open([key]),
    onContextMenu: (event: React.MouseEvent) => itemMenu(event, key),
    onRename: (name: string | undefined) => rename(key, name),
  });

  return (
    <Flex direction="column" h="full" bg="editorSidebarBg" role="region" aria-label="Content browser"
      sx={{ '*': { scrollbarWidth: 'thin', scrollbarColor: 'var(--chakra-colors-whiteAlpha-300) transparent' } }}>
      <HStack px={2} py={1} spacing={2} bg="editorHeaderBg" borderBottom="1px" borderColor="editorShellBorder">
        <Button size="xs" colorScheme="blue" flexShrink={0} leftIcon={<Icon as={FiPlus} />} rightIcon={<Icon as={FiChevronDown} />}
          onClick={(event) => {
            const { left, bottom } = event.currentTarget.getBoundingClientRect();
            setMenu({ x: left, y: bottom + 2, items: createItems(folder) });
          }}>New</Button>
        <Breadcrumb folder={searching ? undefined : wantedFolder === FAVORITES ? 'Favorites' : wantedFolder === RECENT ? 'Recent' : folder}
          isList={isList} onDrop={drop} />
        <Text fontSize="10px" color="editorMutedText" whiteSpace="nowrap">
          {items.length === 1 ? '1 item' : `${items.length} items`}{selected.length > 0 && ` · ${selected.length} selected`}
        </Text>
        <InputGroup size="xs" flex={1} minW="120px" maxW="420px" ml="auto">
          <InputLeftElement pointerEvents="none"><Icon as={FiSearch} color="editorMutedText" /></InputLeftElement>
          <Input ref={searchField} aria-label="Search content" placeholder="Search names and tags" value={query}
            onChange={(event) => search({ query: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === 'Escape') search({ query: '' });
              if (event.key !== 'Enter' && event.key !== 'ArrowDown') return;
              event.preventDefault();
              if (items[0]) select([items[0]]);
              grid.current?.focus();
            }} />
          {query && <InputRightElement>
            <IconButton aria-label="Clear search" icon={<Icon as={FiX} />} size="xs" h={5} minW={5} variant="ghost" onClick={() => search({ query: '' })} />
          </InputRightElement>}
        </InputGroup>
        <FilterMenu<EditorResourceTypeId> label="Type" options={typeOptions} selected={types} onChange={(value) => search({ types: value })} />
        <FilterMenu label="Tag" options={tagOptions} selected={tags} onChange={(value) => search({ tags: value })} />
        <IconButton aria-label="Collapse content browser" title="Collapse (Ctrl+Space)" icon={<Icon as={FiChevronDown} />} size="xs" variant="ghost"
          onClick={() => setOpen(false)} />
      </HStack>
      <Flex flex={1} minH={0}>
        <Box w="180px" flexShrink={0} overflowY="auto" borderRight="1px" borderColor="editorShellBorder" onKeyDown={onKeyDown} tabIndex={-1}>
          <FolderTree root={tree} onDrop={drop} onContextMenu={folderMenu} />
        </Box>
        <Box ref={grid} role="listbox" aria-label="Content" aria-multiselectable tabIndex={0} flex={1} minW={0} overflowY="auto" p={2}
          _focusVisible={{ outline: 'none' }} onKeyDown={onKeyDown} onClick={() => select([])}
          onContextMenu={(event) => showMenu(event, createItems(folder))}>
          <Box display="grid" gridTemplateColumns={`repeat(auto-fill, ${FOLDER_WIDTH}px)`} gap={1}
            mb={shownFolders.length && shownResources.length ? 2 : 0}>
            {shownFolders.map((entry) => (
              <FolderTile key={entry.path} {...tileProps(folderKey(entry.path))} name={entry.name} count={entry.count}
                onDrop={(keys) => void drop(keys, entry.path)} />
            ))}
          </Box>
          <Box display="grid" gridTemplateColumns={`repeat(auto-fill, ${TILE_WIDTH}px)`} gap={1}>
            {shownResources.map((resource) => (
              <ResourceTile key={resource.key} {...tileProps(resource.key)} resource={resource}
                favorite={favorites.includes(resource.key)} showDetails={searching} />
            ))}
          </Box>
          {!items.length && (
            <Text role="status" fontSize="sm" color="editorMutedText" textAlign="center" mt={6}>
              {searching ? 'Nothing matches.' : wantedFolder === FAVORITES ? 'Right-click content to add it to the favorites.'
                : wantedFolder === RECENT ? 'Nothing opened yet.' : 'This folder is empty. Drag content here, or create it with New.'}
            </Text>
          )}
        </Box>
        {selectedResources.length > 0 && (
          <Box w="230px" flexShrink={0} borderLeft="1px" borderColor="editorShellBorder">
            <DetailsPanel resources={selectedResources} suggestions={suggestions}
              onOpen={(document) => onOpenDocument(document, { pin: true })}
              onTagsChange={(added, removed) => void attempt('Could not change the tags', () =>
                run(tagChange(selectedResources.map(({ key }) => key), added, removed)))} />
          </Box>
        )}
      </Flex>
      {menu && <ContentMenu menu={menu} onClose={() => setMenu(null)} />}
      <WorkspaceCreateDialog state={creating} onClose={() => setCreating(null)} onOpenDocument={onOpenDocument} />
      <WorkspaceEditDialog state={editing} onClose={() => setEditing(null)} onOpenDocument={onOpenDocument} />
      {deleting && <DeleteDialog keys={deleting} onClose={() => setDeleting(null)} />}
    </Flex>
  );
});

/** The item above or below another: folders and resources are laid out in columns of different widths. */
function itemInNextRow(grid: HTMLElement, key: string, direction: -1 | 1): string | undefined {
  const tiles = [...grid.querySelectorAll<HTMLElement>('[data-item]')].map((tile) => ({ key: tile.dataset.item!, box: tile.getBoundingClientRect() }));
  const from = tiles.find((tile) => tile.key === key)!.box;
  const beyond = tiles.filter(({ box }) => (box.top - from.top) * direction > 1);
  const row = Math.min(...beyond.map(({ box }) => (box.top - from.top) * direction));
  return beyond.filter(({ box }) => (box.top - from.top) * direction < row + 1)
    .sort((a, b) => Math.abs(a.box.left - from.left) - Math.abs(b.box.left - from.left))[0]?.key;
}

/** Where the shown folder lies; each part opens it and takes dropped content. `folder` is undefined for a search. */
function Breadcrumb({ folder, isList, onDrop }: { folder: string | undefined; isList: boolean; onDrop: (keys: string[], folder: string) => void }) {
  if (folder === undefined || isList)
    return <Text fontSize="xs" color="white" flexShrink={0}>{folder ?? 'All content'}</Text>;
  return (
    <HStack spacing={0} minW={0} overflow="hidden">
      {['', ...parentFolders(folder), ...(folder ? [folder] : [])].map((path, index) => (
        <React.Fragment key={path}>
          {index > 0 && <Icon as={FiChevronRight} boxSize={3} color="editorMutedText" flexShrink={0} />}
          <Crumb path={path} current={path === folder} onDrop={onDrop} />
        </React.Fragment>
      ))}
    </HStack>
  );
}

function Crumb({ path, current, onDrop }: { path: string; current: boolean; onDrop: (keys: string[], folder: string) => void }) {
  const openFolder = useContentBrowserStore((state) => state.openFolder);
  const { over, dropProps } = useContentDrop((keys) => onDrop(keys, path));
  return (
    <Text as="button" fontSize="xs" px={1} borderRadius="sm" whiteSpace="nowrap" color={current ? 'white' : 'editorMutedText'}
      _hover={{ bg: 'editorHoverBg', color: 'white' }} {...(over && dropStyle)} onClick={() => openFolder(path)} {...dropProps}>
      {path ? folderName(path) : 'All content'}
    </Text>
  );
}

function DeleteDialog({ keys, onClose }: { keys: string[]; onClose: () => void }) {
  const { resourceMap } = useResourceCatalog();
  const cancel = React.useRef<HTMLButtonElement>(null);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  // The names stay as they were asked about while the resources go.
  const [entries] = React.useState(() => keys.map((key) => {
    const path = folderOfKey(key);
    const resource = resourceMap.get(key);
    return { path, document: resource?.document, name: path !== undefined ? folderName(path) : resource!.label };
  }));
  const refusals = entries.map(({ document }) => editorResourceDeleteRefusal(document)).filter(Boolean);
  const problem = error || refusals.join(' ');
  const confirm = async () => {
    setBusy(true);
    try {
      for (const { path, document } of entries) {
        if (path !== undefined) await fileSystem.removeFolder(path);
        else await deleteEditorResourceDocument(document);
      }
      onClose();
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : String(failure);
      setError(message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AlertDialog isOpen leastDestructiveRef={cancel} onClose={onClose}>
      <AlertDialogOverlay>
        <AlertDialogContent>
          <AlertDialogHeader>Delete {entries.length === 1 ? entries[0].name : `${entries.length} items`}?</AlertDialogHeader>
          <AlertDialogBody>
            {problem || (entries.every(({ path }) => path !== undefined) ? 'Only empty folders can be deleted.'
              : `This removes ${entries.length === 1 ? 'the file' : entries.map(({ name }) => name).join(', ')} from the project. It cannot be undone.`)}
          </AlertDialogBody>
          <AlertDialogFooter>
            <Button ref={cancel} onClick={onClose} isDisabled={busy}>Cancel</Button>
            <Button colorScheme="red" ml={3} onClick={() => void confirm()} isLoading={busy} isDisabled={Boolean(problem)}>Delete</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialogOverlay>
    </AlertDialog>
  );
}
