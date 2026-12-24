import React from 'react';
import { Box, HStack, Icon, Text } from '@chakra-ui/react';
import type { IconType } from 'react-icons';
import { FiChevronDown, FiChevronRight, FiClock, FiFolder, FiGrid, FiStar } from 'react-icons/fi';
import type { FolderNode } from '../../lib/contentFolders';
import { folderKey } from '../../lib/projectContent';
import { FAVORITES, RECENT, useContentBrowserStore } from '../../store/useContentBrowserStore';
import { dropStyle, startContentDrag, useContentDrop } from './contentDrag';

interface FolderTreeProps {
  root: FolderNode;
  onDrop: (keys: string[], folder: string) => void;
  onContextMenu: (event: React.MouseEvent, folder: string) => void;
}

/** The project's folders, with the starred and last opened content above them. */
export const FolderTree = ({ root, ...actions }: FolderTreeProps) => (
  <Box role="tree" aria-label="Folders" py={1} px={1}>
    <Row path={FAVORITES} label="Favorites" icon={FiStar} depth={0} />
    <Row path={RECENT} label="Recent" icon={FiClock} depth={0} />
    <Folder node={root} depth={0} {...actions} />
  </Box>
);

function Folder({ node, depth, onDrop, onContextMenu }: { node: FolderNode; depth: number } & Omit<FolderTreeProps, 'root'>) {
  const isRoot = node.path === '';
  const expanded = useContentBrowserStore((state) => isRoot || state.expanded.includes(node.path));
  return (
    <>
      <Row path={node.path} label={node.name} icon={isRoot ? FiGrid : FiFolder} depth={depth} count={node.count}
        expanded={!isRoot && node.children.length ? expanded : undefined}
        onDrop={(keys) => onDrop(keys, node.path)}
        onContextMenu={(event) => onContextMenu(event, node.path)} />
      {expanded && node.children.map((child) => (
        <Folder key={child.path} node={child} depth={isRoot ? 0 : depth + 1} onDrop={onDrop} onContextMenu={onContextMenu} />
      ))}
    </>
  );
}

function Row({ path, label, icon, depth, count, expanded, onDrop, onContextMenu }: {
  path: string;
  label: string;
  icon: IconType;
  depth: number;
  count?: number;
  /** Undefined for a row that does not open. */
  expanded?: boolean;
  onDrop?: (keys: string[]) => void;
  onContextMenu?: (event: React.MouseEvent) => void;
}) {
  const shown = useContentBrowserStore((state) => state.folder === path);
  const openFolder = useContentBrowserStore((state) => state.openFolder);
  const toggleExpanded = useContentBrowserStore((state) => state.toggleExpanded);
  const { over, dropProps } = useContentDrop(onDrop);
  return (
    <HStack role="treeitem" aria-selected={shown} aria-expanded={expanded} spacing={1} h={5} pr={2} borderRadius="sm"
      pl={`${4 + depth * 12}px`} cursor="pointer" color={shown ? 'white' : 'editorText'} bg={shown ? 'editorActiveBg' : undefined}
      _hover={shown ? undefined : { bg: 'editorHoverBg' }} {...(over && dropStyle)}
      draggable={Boolean(onDrop && path)} onDragStart={(event) => startContentDrag(event, [folderKey(path)], label)}
      onClick={() => openFolder(path)} onDoubleClick={() => expanded !== undefined && toggleExpanded(path)}
      onContextMenu={onContextMenu} {...dropProps}>
      <Box boxSize={4} flexShrink={0} display="grid" placeItems="center" onClick={(event: React.MouseEvent) => {
        if (expanded === undefined) return;
        event.stopPropagation();
        toggleExpanded(path);
      }}>
        {expanded !== undefined && <Icon as={expanded ? FiChevronDown : FiChevronRight} boxSize={3} color="editorMutedText" />}
      </Box>
      <Icon as={icon} boxSize={3} flexShrink={0} color="editorMutedText" />
      <Text fontSize="xs" flex={1} minW={0} isTruncated title={path || undefined}>{label}</Text>
      {count !== undefined && <Text fontSize="10px" color="editorMutedText">{count}</Text>}
    </HStack>
  );
}
