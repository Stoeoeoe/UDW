import { useCallback, useMemo, useState } from 'react';
import { Box, Button, Grid, Heading, HStack, Input, Tag, Text, VStack, Wrap } from '@chakra-ui/react';
import type { ArchitectureKit, PieceBox } from '../../../lib/buildings/architectureKit';
import { appearanceSchema, initialKitAppearance } from '../../../lib/buildings/kitAppearance';
import { kitPartDocument, type KitPart } from '../../../lib/buildings/kitParts';
import { fileSystem } from '../../../lib/fileSystem';
import { useEditorStore } from '../../../store/useEditorStore';
import { useResolvedKitsStore } from '../../../store/useResolvedKitsStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import type { BuildingKit } from '../../../types/building';
import { AssetGallery, type LibraryAsset } from '../../common/AssetLibraryPicker';
import { DetailPanel } from '../../common/DetailPanel';
import { InspectorSection } from '../../common/Fields';
import { EmptyScreen } from '../common/EmptyScreen';
import { ArchitecturePreview } from './ArchitecturePreview';
import { StretchEditor } from './KitGlobalControls';
import { renderKitPieceThumbnail } from './kitThumbnails';

const formatTiles = ([x, y, z]: readonly [number, number, number]) =>
  `${[x, y, z].map((value) => Number(value.toFixed(2))).join(' × ')} tiles`;

export function KitPiecesEditor({ kit, part }: {
  kit: BuildingKit;
  part: Extract<KitPart, { view: 'pieces' | 'piece' }>;
}) {
  const resolved = useResolvedKitsStore((state) => state.kits[kit.id]);
  const appearance = useMemo(
    () => resolved?.status === 'ready'
      ? (kit.appearance ? appearanceSchema.parse(kit.appearance) : initialKitAppearance(resolved.kit))
      : undefined,
    [kit.appearance, resolved],
  );
  const resolvedKit = useMemo(
    () => resolved?.status === 'ready' && appearance ? { ...resolved.kit, appearance } : undefined,
    [appearance, resolved],
  );
  return (
    <DetailPanel>
      {resolvedKit ? (
        <PiecesWorkspace kit={kit} resolvedKit={resolvedKit} part={part} />
      ) : (
        <Text role={resolved?.status === 'error' ? 'alert' : undefined} color={resolved?.status === 'error' ? 'editorDangerText' : 'editorMutedText'}>
          {resolved?.status === 'error' ? resolved.error : kit.source ? 'Reading the kit…' : 'Choose and load a kit manifest to browse pieces.'}
        </Text>
      )}
    </DetailPanel>
  );
}

function PiecesWorkspace({ kit, resolvedKit, part }: {
  kit: BuildingKit;
  resolvedKit: ArchitectureKit;
  part: Extract<KitPart, { view: 'pieces' | 'piece' }>;
}) {
  const open = (target: KitPart) => {
    const current = useEditorStore.getState().buildingKits.find(({ id }) => id === kit.id) ?? kit;
    useWorkspaceStore.getState().openDocument(kitPartDocument(current, target), { pin: true });
  };
  if (part.view === 'pieces') {
    return <PiecesOverview kit={kit} resolvedKit={resolvedKit} onOpen={(piece) => open({ view: 'piece', piece })} />;
  }
  const piece = resolvedKit.geometry.find(({ id }) => id === part.piece);
  if (!piece) {
    return (
      <EmptyScreen
        icon="🗂️"
        title="Removed from the manifest"
        description="Re-export from Blender or choose another piece from Pieces."
      />
    );
  }
  return <PieceDetail key={piece.id} kit={kit} resolvedKit={resolvedKit} piece={piece} onOpen={open} />;
}

function PiecesOverview({ kit, resolvedKit, onOpen }: {
  kit: BuildingKit;
  resolvedKit: ArchitectureKit;
  onOpen: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const cards = useMemo<(LibraryAsset & { materialLabel: string })[]>(() =>
    resolvedKit.geometry.map((piece) => ({
      id: piece.id,
      name: piece.id,
      category: piece.category,
      materialLabel: piece.material ?? piece.texture ?? '',
      detail: `${formatTiles(piece.sizeTiles)}${piece.stretch ? ' · stretches' : ''}`,
    })),
  [resolvedKit.geometry]);
  const categories = useMemo(
    () => ['All', ...new Set(cards.map(({ category }) => category).filter((category): category is string => Boolean(category))).values()].sort((a, b) =>
      a === 'All' ? -1 : b === 'All' ? 1 : a.localeCompare(b),
    ),
    [cards],
  );
  const counts = useMemo(() => {
    const map = new Map<string, number>([['All', cards.length]]);
    for (const card of cards) {
      if (card.category) map.set(card.category, (map.get(card.category) ?? 0) + 1);
    }
    return map;
  }, [cards]);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const visible = cards.filter(({ id, category, detail, materialLabel }) =>
    (filter === 'All' || filter === category) &&
    words.every((word) => `${id} ${category ?? ''} ${detail ?? ''} ${materialLabel}`.toLowerCase().includes(word)),
  );
  const loadThumbnail = useCallback(
    ({ id }: LibraryAsset, signal: AbortSignal) => renderKitPieceThumbnail(resolvedKit, id, signal),
    [resolvedKit],
  );
  return (
    <VStack align="stretch" spacing={4}>
      <HStack justify="space-between" flexWrap="wrap" gap={3}>
        <Input aria-label="Search pieces" placeholder="Search pieces" size="sm" maxW="320px"
          value={query} onChange={({ target }) => setQuery(target.value)} />
        {resolvedKit.blend && <BlenderActions source={kit.source} blend={resolvedKit.blend} />}
      </HStack>
      {cards.length > 0 && (
        <HStack role="group" aria-label="Filter pieces" spacing={1} flexWrap="wrap">
          {categories.map((value) => (
            <Button key={value} size="xs" variant={filter === value ? 'solid' : 'ghost'}
              aria-pressed={filter === value} onClick={() => setFilter(value)}>
              {value} <Text as="span" ml={1.5} color="editorMutedText">{counts.get(value) ?? 0}</Text>
            </Button>
          ))}
        </HStack>
      )}
      {visible.length ? (
        <AssetGallery assets={visible} loadThumbnail={loadThumbnail}
          minCardWidth="172px" thumbnailHeight="132px" onSelect={({ id }) => onOpen(id)} />
      ) : (
        <Text role="status" color="editorMutedText" fontSize="sm">
          {cards.length ? 'No pieces match this search.' : 'Export pieces from Blender to populate this kit.'}
        </Text>
      )}
    </VStack>
  );
}

function PieceDetail({ kit, resolvedKit, piece, onOpen }: {
  kit: BuildingKit;
  resolvedKit: ArchitectureKit;
  piece: ArchitectureKit['geometry'][number];
  onOpen: (part: KitPart) => void;
}) {
  const usedIn = useMemo(
    () => resolvedKit.appearance.modules.filter((module) => module.pieces.some((placed) => placed.piece === piece.id)),
    [piece.id, resolvedKit.appearance.modules],
  );
  return (
    <Grid templateColumns={{ base: 'minmax(0, 1fr)', xl: 'minmax(0, 1.4fr) minmax(0, 1fr)' }} gap={5} alignItems="start">
      <Box order={{ base: 0, xl: 1 }} as="section" aria-label="Piece preview" borderWidth="1px"
        borderColor="editorShellBorder" borderRadius="md" h="420px" minW={0}>
        <ArchitecturePreview kit={resolvedKit} pieceId={piece.id} />
      </Box>
      <VStack align="stretch" spacing={5} minW={0}>
        <VStack align="stretch" spacing={1}>
          <Button variant="link" size="xs" alignSelf="start" onClick={() => onOpen({ view: 'pieces' })}>
            Pieces
          </Button>
          <HStack spacing={2} flexWrap="wrap">
            <Heading size="sm">{piece.id}</Heading>
            <Tag size="sm">{piece.category}</Tag>
          </HStack>
          <Text fontSize="xs" color="editorMutedText">{formatTiles(piece.sizeTiles)}</Text>
          <Text fontSize="xs" fontFamily="mono" color="editorMutedText">
            {piece.material ? `Material: ${piece.material}` : `Texture: ${piece.texture}`}
          </Text>
          <Text fontSize="xs" fontFamily="mono" color="editorMutedText">{piece.file}</Text>
        </VStack>
        {resolvedKit.blend && (
          <InspectorSection title="Blender source">
            <Text fontSize="xs" fontFamily="mono" noOfLines={1} title={resolvedKit.blend}>{resolvedKit.blend}</Text>
            <BlenderActions source={kit.source} blend={resolvedKit.blend} />
          </InspectorSection>
        )}
        <InspectorSection title="Used in modules">
          {usedIn.length ? (
            <Wrap spacing={2}>
              {usedIn.map((module) => (
                <Button key={module.id} size="xs" variant="outline"
                  onClick={() => onOpen({ view: 'module', module: module.id })}>
                  {module.name}
                </Button>
              ))}
            </Wrap>
          ) : (
            <Text fontSize="xs" color="editorMutedText">Not placed in any module yet.</Text>
          )}
        </InspectorSection>
        {piece.boxes && (
          <InspectorSection title="Stretch spans">
            <StretchEditor key={piece.id} kit={resolvedKit} source={kit.source}
              piece={piece as ArchitectureKit['geometry'][number] & { boxes: PieceBox[] }} />
          </InspectorSection>
        )}
      </VStack>
    </Grid>
  );
}

function BlenderActions({ source, blend }: { source: string; blend: string }) {
  const pieceExport = useResolvedKitsStore((state) => state.exports[source]);
  const exportPieces = useResolvedKitsStore((state) => state.exportPieces);
  const [blenderError, setBlenderError] = useState('');
  const openBlender = async () => {
    setBlenderError('');
    try {
      await fileSystem.openInBlender(blend);
    } catch (failure) {
      setBlenderError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  return (
    <VStack align="stretch" spacing={1}>
      <HStack spacing={2}>
        <Button size="xs" onClick={() => void openBlender()}>Open in Blender</Button>
        <Button size="xs" onClick={() => void exportPieces(source)} isLoading={pieceExport?.busy}>
          Export again
        </Button>
      </HStack>
      {pieceExport?.count !== undefined && !pieceExport.busy && (
        <Text fontSize="xs" color="editorMutedText">Exported {pieceExport.count} pieces from Blender.</Text>
      )}
      {(pieceExport?.error || blenderError) && (
        <Text role="alert" fontSize="xs" color="editorDangerText" whiteSpace="pre-wrap">
          {pieceExport?.error || blenderError}
        </Text>
      )}
    </VStack>
  );
}
