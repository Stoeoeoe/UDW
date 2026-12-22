import { useState } from 'react';
import { Button, HStack, Input, Text, VStack } from '@chakra-ui/react';
import { AddIcon } from '@chakra-ui/icons';
import { AssetGallery } from '../../common/AssetLibraryPicker';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { useModuleLibrary } from './useModuleLibrary';

const filters = ['All', 'Enclosed', 'Open'] as const;

export function KitModulesOverview({ kit, onAdd, onOpen }: {
  kit: ArchitectureKit;
  onAdd: () => void;
  onOpen: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<typeof filters[number]>('All');
  const { cards, loadThumbnail } = useModuleLibrary(kit);
  const openCount = cards.filter(({ module }) => module.open).length;
  const counts = { All: cards.length, Enclosed: cards.length - openCount, Open: openCount };
  const words = query.trim().toLowerCase().split(/\s+/);
  const visible = cards.filter(({ id, name, category, detail }) =>
    (filter === 'All' || filter === category) && words.every((word) => `${name} ${id} ${category} ${detail}`.toLowerCase().includes(word)));

  return (
    <VStack align="stretch" spacing={4}>
      <HStack justify="space-between" flexWrap="wrap" gap={3}>
        <Input aria-label="Search modules" placeholder="Search modules" size="sm" maxW="320px"
          value={query} onChange={({ target }) => setQuery(target.value)} />
        <Button size="sm" colorScheme="teal" leftIcon={<AddIcon boxSize={3} />} onClick={onAdd}>Add module</Button>
      </HStack>
      {cards.length > 0 && <HStack role="group" aria-label="Filter modules" spacing={1} flexWrap="wrap">
        {filters.map((value) => (
          <Button key={value} size="xs" variant={filter === value ? 'solid' : 'ghost'}
            aria-pressed={filter === value} onClick={() => setFilter(value)}>
            {value} <Text as="span" ml={1.5} color="editorMutedText">{counts[value]}</Text>
          </Button>
        ))}
      </HStack>}
      {visible.length ? <AssetGallery assets={visible} loadThumbnail={loadThumbnail}
        minCardWidth="172px" thumbnailHeight="132px" onSelect={({ id }) => onOpen(id)} /> :
        <Text role="status" color="editorMutedText" fontSize="sm">
          {cards.length ? 'No modules match this search.' : 'Add a module to start building this kit’s library.'}
        </Text>}
    </VStack>
  );
}
