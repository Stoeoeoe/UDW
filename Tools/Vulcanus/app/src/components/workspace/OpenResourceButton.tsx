import React from 'react';
import { Tooltip } from '@chakra-ui/react';
import { FiExternalLink } from 'react-icons/fi';
import { useResourceCatalog } from '../../hooks/ResourceCatalog';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import type { ResourceKey } from '../../lib/resourceReferences';
import { GhostIconButton } from '../common/IconButtons';

export function useResourceIndex() {
  return useResourceCatalog().resourceMap;
}

/** Opens the referenced resource in its own tab, next to the field that names it. Disabled when it does not exist. */
export const OpenResourceButton: React.FC<{ resource: ResourceKey | null; label?: string }> = ({
  resource,
  label = 'Open',
}) => {
  const index = useResourceIndex();
  const openDocument = useWorkspaceStore((state) => state.openDocument);
  const target = resource?.id ? index.get(`${resource.type}:${resource.id}`) : undefined;
  return (
    <Tooltip hasArrow label={target ? `${label} ${target.label}` : label}>
      <GhostIconButton
        aria-label={label}
        icon={<FiExternalLink />}
        size="xs"
        isDisabled={!target}
        onClick={() => target && openDocument(target.document, { pin: true })}
      />
    </Tooltip>
  );
};
