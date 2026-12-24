import React from 'react';
import { HStack } from '@chakra-ui/react';
import { FiCrosshair, FiExternalLink } from 'react-icons/fi';
import { useResourceCatalog } from '../../hooks/ResourceCatalog';
import { useContentBrowserStore } from '../../store/useContentBrowserStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import type { ResourceKey } from '../../lib/resourceReferences';
import { GhostIconButton } from '../common/IconButtons';

export function useResourceIndex() {
  return useResourceCatalog().resourceMap;
}

/** Follows a field's reference: opens the resource, or shows it in the content browser. Disabled when it does not exist. */
export const OpenResourceButton: React.FC<{ resource: ResourceKey | null; label?: string }> = ({
  resource,
  label = 'Open',
}) => {
  const index = useResourceIndex();
  const openLink = useWorkspaceStore((state) => state.openLink);
  const reveal = useContentBrowserStore((state) => state.reveal);
  const target = resource?.id ? index.get(`${resource.type}:${resource.id}`) : undefined;
  return (
    <HStack spacing={0} flexShrink={0}>
      <GhostIconButton
        aria-label={label}
        tooltip={target ? `${label} ${target.label}` : label}
        icon={<FiExternalLink />}
        isDisabled={!target}
        onClick={() => target && openLink(target.document)}
      />
      <GhostIconButton
        aria-label="Show in content browser"
        tooltip="Show in content browser"
        icon={<FiCrosshair />}
        isDisabled={!target}
        onClick={() => target && reveal(target.key)}
      />
    </HStack>
  );
};
