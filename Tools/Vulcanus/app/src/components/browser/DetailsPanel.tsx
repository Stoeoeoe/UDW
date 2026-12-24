import React from 'react';
import { Box, HStack, Icon, IconButton, Text, VStack } from '@chakra-ui/react';
import { FiChevronDown, FiChevronRight, FiPlus, FiTrash2 } from 'react-icons/fi';
import { useResourceCatalog, type ProjectResource } from '../../hooks/ResourceCatalog';
import { kitPartActions } from '../../lib/buildings/kitPartActions';
import { kitPartNodes, type KitPartNode } from '../../lib/buildings/kitParts';
import { hasOwnFile, normalizeTag } from '../../lib/projectContent';
import { projectReferences } from '../../lib/projectReferences';
import { usedBy } from '../../lib/resourceReferences';
import { useEditorStore } from '../../store/useEditorStore';
import { useResolvedKitsStore } from '../../store/useResolvedKitsStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import type { WorkspaceDocument } from '../../types/workspace';
import { TagsField } from '../common/TagsField';
import { SectionLabel } from '../common/Typography';
import { ResourceThumbnail } from '../thumbnails/ResourceThumbnail';

interface DetailsPanelProps {
  resources: ProjectResource[];
  suggestions: string[];
  onTagsChange: (added: string[], removed: string[]) => void;
  onOpen: (document: WorkspaceDocument) => void;
}

/** What the selected resources are, with the tags they share. */
export function DetailsPanel({ resources, suggestions, onTagsChange, onOpen }: DetailsPanelProps) {
  const [first] = resources;
  const shared = first.tags.filter((tag) => resources.every((resource) => resource.tags.includes(tag)));
  const single = resources.length === 1;
  return (
    <VStack align="stretch" spacing={3} p={3} h="full" overflowY="auto" aria-label="Details" role="region">
      {single && <Box alignSelf="center"><ResourceThumbnail type={first.type} id={first.id} size={128} /></Box>}
      <Box>
        <Text fontSize="sm" fontWeight="semibold" color="white">{single ? first.label : `${resources.length} items`}</Text>
        {single && (
          <>
            <Text fontSize="xs" color="editorMutedText">{first.typeLabel} · {first.folder || 'All content'}</Text>
            <Text fontSize="10px" color="editorMutedText" userSelect="text" wordBreak="break-all">{first.id}</Text>
          </>
        )}
      </Box>
      <Box>
        <SectionLabel mb={1}>{single ? 'Tags' : 'Shared tags'}</SectionLabel>
        {resources.every(({ type }) => hasOwnFile(type))
          ? <TagsField key={resources.map(({ key }) => key).join()} value={shared} suggestions={suggestions} onChange={(entered) => {
            const tags = entered.map(normalizeTag);
            const added = tags.filter((tag) => tag && !shared.includes(tag));
            const removed = shared.filter((tag) => !tags.includes(tag));
            if (added.length || removed.length) onTagsChange(added, removed);
          }} />
          : <Text fontSize="xs" color="editorMutedText">Terrain and music cannot be tagged yet.</Text>}
      </Box>
      {single && first.type === 'building-kit' && <KitParts kitId={first.id} onOpen={onOpen} />}
      {single && <UsedBy resource={first} />}
    </VStack>
  );
}

function UsedBy({ resource: { type, id } }: { resource: ProjectResource }) {
  const { resourceMap } = useResourceCatalog();
  const openLink = useWorkspaceStore((state) => state.openLink);
  const users = React.useMemo(() => {
    const keys = usedBy(projectReferences(), { type, id }).map(({ from }) => `${from.type}:${from.id}`);
    return [...new Set(keys)];
  }, [type, id]);
  const shown = users.map((key) => resourceMap.get(key)).filter((user): user is ProjectResource => Boolean(user));
  return (
    <Box>
      <SectionLabel mb={1}>Used by</SectionLabel>
      {shown.map((user) => (
        <Text key={user.key} as="button" display="block" w="full" textAlign="left" fontSize="xs" noOfLines={1} px={1} borderRadius="sm"
          _hover={{ bg: 'editorHoverBg', color: 'white' }} onClick={() => openLink(user.document)}>
          {user.label} <Box as="span" color="editorMutedText">{user.typeLabel}</Box>
        </Text>
      ))}
      {!shown.length && <Text fontSize="xs" color="editorMutedText">Nothing</Text>}
    </Box>
  );
}

/** The parts of a kit that open in their own tabs, such as its room kinds. */
function KitParts({ kitId, onOpen }: { kitId: string; onOpen: DetailsPanelProps['onOpen'] }) {
  const kit = useEditorStore((state) => state.buildingKits.find(({ id }) => id === kitId));
  const resolved = useResolvedKitsStore((state) => state.kits[kitId]);
  if (!kit) return null;
  return (
    <Box>
      <SectionLabel mb={1}>Parts</SectionLabel>
      {kitPartNodes(kit, resolved).map((node) => <KitPartRow key={node.id} node={node} depth={0} onOpen={onOpen} />)}
    </Box>
  );
}

function KitPartRow({ node, depth, onOpen }: { node: KitPartNode; depth: number; onOpen: DetailsPanelProps['onOpen'] }) {
  const [expanded, setExpanded] = React.useState(false);
  const { add, remove } = kitPartActions(node.document);
  return (
    <>
      <HStack role="group" spacing={1} h={5} pl={`${depth * 10}px`} borderRadius="sm" cursor="pointer" _hover={{ bg: 'editorHoverBg' }}
        onClick={() => node.document ? onOpen(node.document) : setExpanded(!expanded)}>
        <Box boxSize={4} display="grid" placeItems="center" flexShrink={0} onClick={(event: React.MouseEvent) => {
          event.stopPropagation();
          setExpanded(!expanded);
        }}>
          {node.children && <Icon as={expanded ? FiChevronDown : FiChevronRight} boxSize={3} />}
        </Box>
        <Text fontSize="xs" flex={1} noOfLines={1}>{node.label}</Text>
        {add && <RowButton label={add.label} icon={FiPlus} onClick={() => { setExpanded(true); onOpen(add.run()); }} />}
        {remove && <RowButton label={remove.label} icon={FiTrash2} onClick={remove.run} />}
      </HStack>
      {expanded && node.children?.map((child) => <KitPartRow key={child.id} node={child} depth={depth + 1} onOpen={onOpen} />)}
    </>
  );
}

const RowButton = ({ label, icon, onClick }: { label: string; icon: React.ElementType; onClick: () => void }) => (
  <IconButton aria-label={label} title={label} icon={<Icon as={icon} boxSize={3} />} size="xs" h={4} minW={4} variant="ghost"
    opacity={0} _groupHover={{ opacity: 1 }} _focusVisible={{ opacity: 1 }}
    onClick={(event) => { event.stopPropagation(); onClick(); }} />
);
