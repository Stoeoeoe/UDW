import React from 'react';
import { Box, Icon, Input, Text, type BoxProps } from '@chakra-ui/react';
import { FiFolder, FiStar } from 'react-icons/fi';
import type { ProjectResource } from '../../hooks/ResourceCatalog';
import { useWorkspaceDirty } from '../../hooks/useWorkspaceDirty';
import { getEditorResourceType } from '../../lib/editorResourceTypes';
import { ResourceThumbnail } from '../thumbnails/ResourceThumbnail';
import { dropStyle, startContentDrag, useContentDrop } from './contentDrag';

interface TileProps {
  itemKey: string;
  selected: boolean;
  renaming: boolean;
  /** What a drag starting here takes along. */
  dragged: () => string[];
  onSelect: (event: React.MouseEvent) => void;
  onOpen: () => void;
  onContextMenu: (event: React.MouseEvent) => void;
  /** The new name, or nothing if the user gave up renaming. */
  onRename: (name: string | undefined) => void;
}

export const TILE_WIDTH = 86;
export const FOLDER_WIDTH = 160;
const PICTURE_SIZE = 76;

export function FolderTile({ name, count, onDrop, ...tile }: TileProps & {
  name: string;
  count: number;
  onDrop: (keys: string[]) => void;
}) {
  const { over, dropProps } = useContentDrop(onDrop);
  return (
    <Tile {...tile} name={name} over={over} {...dropProps} display="flex" alignItems="center" gap={1.5} px={1.5} py={0.5}
      picture={<Icon as={FiFolder} boxSize={3.5} flexShrink={0} color="editorMutedText" fill="whiteAlpha.200" />}>
      <Text fontSize="10px" color="editorMutedText" ml="auto">{count}</Text>
    </Tile>
  );
}

export function ResourceTile({ resource, favorite, showDetails, ...tile }: TileProps & {
  resource: ProjectResource;
  favorite: boolean;
  /** Its type and tags too, where results from everywhere are mixed. */
  showDetails: boolean;
}) {
  const dirty = useWorkspaceDirty(resource.document, 'tree');
  return (
    <Tile {...tile} name={resource.label} title={`${resource.label}\n${resource.typeLabel}\n${resource.id}\n${resource.folder}`}
      picture={<Box position="relative" display="grid" placeItems="center" borderBottom="2px solid"
        borderColor={getEditorResourceType(resource.type).accentColor}>
        <ResourceThumbnail type={resource.type} id={resource.id} size={PICTURE_SIZE} />
        {favorite && <Icon as={FiStar} aria-label="Favorite" position="absolute" top={1} right={1} boxSize={3} color="yellow.300" fill="currentColor" />}
        {dirty && <Box role="img" aria-label="Unsaved changes" position="absolute" top={1} left={1} boxSize={2} borderRadius="full" bg="orange.400" />}
      </Box>}>
      {showDetails && <Text fontSize="10px" color="editorMutedText" noOfLines={1}>{resource.typeLabel}</Text>}
      {showDetails && resource.tags.length > 0 && (
        <Text fontSize="10px" color="editorMutedText" noOfLines={1}>{resource.tags.map((tag) => `#${tag}`).join(' ')}</Text>
      )}
    </Tile>
  );
}

function Tile({ itemKey, name, title, picture, children, selected, renaming, over, dragged, onSelect, onOpen, onContextMenu,
  onRename, ...box }: React.PropsWithChildren<TileProps & {
  name: string;
  title?: string;
  picture: React.ReactNode;
  over?: boolean;
}> & Omit<BoxProps, 'onSelect'>) {
  return (
    <Box data-item={itemKey} role="option" aria-selected={selected} aria-label={name} title={title} p={1} minW={0}
      borderRadius="md" borderWidth="1px" borderColor={selected ? 'blue.300' : 'transparent'} bg={selected ? 'editorActiveBg' : 'editorPanelBg'}
      _hover={selected ? undefined : { bg: 'editorHoverBg' }} {...(over && dropStyle)}
      draggable={!renaming} onDragStart={(event) => startContentDrag(event, dragged(), name)}
      onClick={onSelect} onDoubleClick={onOpen} onContextMenu={onContextMenu} {...box}>
      {picture}
      {renaming
        ? <NameField name={name} onDone={onRename} />
        : <Text fontSize="xs" color="editorText" isTruncated>{name}</Text>}
      {children}
    </Box>
  );
}

function NameField({ name, onDone }: { name: string; onDone: (name: string | undefined) => void }) {
  const [value, setValue] = React.useState(name);
  // Enter and Escape take the field away, which blurs it.
  const done = React.useRef(false);
  const finish = (result: string | undefined) => {
    if (done.current) return;
    done.current = true;
    onDone(result?.trim() && result.trim() !== name ? result.trim() : undefined);
  };
  return (
    <Input size="xs" px={1} h={5} autoFocus aria-label="Name" value={value} onFocus={(event) => event.target.select()}
      onChange={(event) => setValue(event.target.value)} onBlur={() => finish(value)}
      onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') finish(value);
        if (event.key === 'Escape') finish(undefined);
      }} />
  );
}
