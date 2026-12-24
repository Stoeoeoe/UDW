import React, { useMemo } from 'react';
import {
  Menu,
  MenuButton,
  MenuDivider,
  MenuGroup,
  MenuItem,
  MenuList,
  Text,
} from '@chakra-ui/react';
import { FiLink } from 'react-icons/fi';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { useResourceIndex } from './OpenResourceButton';
import { projectReferences } from '../../lib/projectReferences';
import {
  usedBy,
  usesOf,
  type ResourceKey,
  type ResourceReference,
} from '../../lib/resourceReferences';
import { GhostIconButton } from '../common/IconButtons';

/** Header menu of one resource's links: what it uses and what uses it, each one click from opening. */
export const ResourceLinks: React.FC<{ resource: ResourceKey }> = ({ resource }) => (
  <Menu isLazy placement="bottom-end">
    {({ isOpen }) => (
      <>
        <MenuButton
          as={GhostIconButton}
          aria-label="Links"
          title="What this uses and what uses it"
          icon={<FiLink />}
          size="xs"
        />
        <MenuList maxH="60vh" overflowY="auto" minW="320px" zIndex="popover">
          {isOpen && <LinkRows resource={resource} />}
        </MenuList>
      </>
    )}
  </Menu>
);

interface LinkedResource {
  other: ResourceKey;
  vias: string[];
}

/** One entry per linked resource, however many of its fields hold the link. */
function byResource(references: ResourceReference[], end: 'from' | 'to'): LinkedResource[] {
  const linked = new Map<string, LinkedResource>();
  for (const reference of references) {
    const other = reference[end];
    const key = `${other.type}:${other.id}`;
    const entry = linked.get(key);
    if (entry) entry.vias.push(reference.via);
    else linked.set(key, { other, vias: [reference.via] });
  }
  return [...linked.values()];
}

/** Mounted only while the menu is open, so painting a map does not collect the project's links again. */
const LinkRows: React.FC<{ resource: ResourceKey }> = ({ resource }) => {
  const byKey = useResourceIndex();
  const openLink = useWorkspaceStore((state) => state.openLink);

  const references = useMemo(projectReferences, []);
  const uses = byResource(usesOf(references, resource), 'to');
  const usedByList = byResource(usedBy(references, resource), 'from');

  // A reference to a resource that does not exist is shown but cannot be opened.
  const row = ({ other, vias }: LinkedResource) => {
    const target = byKey.get(`${other.type}:${other.id}`);
    const shown = vias.slice(0, 2).join(', ');
    return (
      <MenuItem
        key={`${other.type}:${other.id}`}
        title={vias.join('\n')}
        isDisabled={!target}
        onClick={() => target && openLink(target.document)}
      >
        <Text as="span" noOfLines={1}>
          {target?.label ?? other.id}
        </Text>
        <Text as="span" ml={2} fontSize="xs" color="editorMutedText" noOfLines={1}>
          {target?.typeLabel ?? 'missing'} · {shown}
          {vias.length > 2 && ` +${vias.length - 2}`}
        </Text>
      </MenuItem>
    );
  };

  if (!uses.length && !usedByList.length)
    return (
      <Text px={3} py={2} fontSize="sm" color="editorMutedText">
        No links
      </Text>
    );
  return (
    <>
      {uses.length > 0 && (
        <MenuGroup title={`Uses (${uses.length})`}>
          {uses.map(row)}
        </MenuGroup>
      )}
      {uses.length > 0 && usedByList.length > 0 && <MenuDivider />}
      {usedByList.length > 0 && (
        <MenuGroup title={`Used by (${usedByList.length})`}>
          {usedByList.map(row)}
        </MenuGroup>
      )}
    </>
  );
};
