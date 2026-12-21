import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Box, Button, Grid, Icon, Image, Input, Modal, ModalBody, ModalCloseButton, ModalContent, ModalFooter,
  ModalHeader, ModalOverlay, SimpleGrid, Text, VStack, Wrap,
} from '@chakra-ui/react';
import { FiBox } from 'react-icons/fi';

export interface LibraryAsset {
  id: string;
  name: string;
  category?: string;
  detail?: string;
}

type ThumbnailLoader<T> = (asset: T, signal: AbortSignal) => Promise<string | undefined>;

function AssetThumbnail<T extends LibraryAsset>({ asset, load, height }: {
  asset: T; load: ThumbnailLoader<T>; height: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [image, setImage] = useState<{ load: ThumbnailLoader<T>; id: string; src: string }>();
  const src = image?.load === load && image.id === asset.id ? image.src : undefined;
  useEffect(() => {
    let request: AbortController | undefined;
    const start = () => {
      if (request || src) return;
      const pending = new AbortController();
      request = pending;
      void load(asset, pending.signal).then((src) => {
        if (!pending.signal.aborted && src) setImage({ load, id: asset.id, src });
      }).catch(() => {
        // The full preview shows asset errors. One missing thumbnail should leave the rest browsable.
      });
    };
    const cancel = () => {
      request?.abort();
      request = undefined;
    };
    const observer = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) start();
      else cancel();
    });
    if (observer) observer.observe(host.current!);
    else start();
    return () => {
      observer?.disconnect();
      cancel();
    };
  }, [asset, src, load]);

  return <Box ref={host} h={height} w="full" position="relative" bg="editorWorkspaceBg" borderRadius="sm"
    display="grid" placeItems="center" overflow="hidden">
    {src ? <Image src={src} alt="" position="absolute" inset={0} m="auto"
      w="90%" h="86%" objectFit="contain" style={{ imageRendering: 'pixelated' }} />
      : <Icon as={FiBox} boxSize={5} color="editorMutedText" aria-hidden />}
  </Box>;
}

/** Visual asset cards shared by the picker and the kit's module overview. */
export function AssetGallery<T extends LibraryAsset>({
  assets, selectedId, loadThumbnail, onSelect, minCardWidth = '120px', thumbnailHeight = '88px',
}: {
  assets: readonly T[];
  selectedId?: string;
  loadThumbnail?: ThumbnailLoader<T>;
  onSelect: (asset: T) => void;
  minCardWidth?: string;
  thumbnailHeight?: string;
}) {
  const thumbnailQueue = useRef(Promise.resolve());
  // Only one preview renders at a time when a row of cards scrolls into view.
  const queueThumbnail = useCallback<ThumbnailLoader<T>>((asset, signal) => {
    const next = thumbnailQueue.current.then(() => signal.aborted ? undefined : loadThumbnail!(asset, signal));
    thumbnailQueue.current = next.then(() => undefined, () => undefined);
    return next;
  }, [loadThumbnail]);
  return (
    <SimpleGrid minChildWidth={minCardWidth} spacing={3}>
      {assets.map((asset) => (
        <Button key={asset.id} variant="outline" aria-pressed={selectedId === undefined ? undefined : asset.id === selectedId}
          isActive={asset.id === selectedId} h="full" p={2} whiteSpace="normal"
          borderColor={asset.id === selectedId ? 'teal.300' : 'editorShellBorder'}
          bg="editorPanelBg" _hover={{ bg: 'editorHoverBg', borderColor: 'teal.400' }}
          alignItems="start" justifyContent="start" textAlign="left" onClick={() => onSelect(asset)}>
          <VStack align="stretch" spacing={1} minW={0} w="full">
            {loadThumbnail && <AssetThumbnail asset={asset} load={queueThumbnail} height={thumbnailHeight} />}
            <Text fontSize="sm" overflowWrap="anywhere">{asset.name}</Text>
            {asset.category && <Text fontSize="xs" fontWeight="normal" color="editorMutedText">{asset.category}</Text>}
            {asset.detail && <Text fontSize="xs" fontWeight="normal" color="editorMutedText">{asset.detail}</Text>}
          </VStack>
        </Button>
      ))}
    </SimpleGrid>
  );
}

/** A searchable asset library with a preview supplied by the editor that owns the assets. */
export function AssetLibraryPicker<T extends LibraryAsset>({
  title, assets, currentId, loadThumbnail, renderPreview, onChoose, onClose, chooseLabel = 'Choose asset',
}: {
  title: string;
  chooseLabel?: string;
  assets: readonly T[];
  currentId?: string;
  loadThumbnail?: ThumbnailLoader<T>;
  renderPreview: (asset: T) => ReactNode;
  onChoose: (asset: T) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>();
  const [selectedId, setSelectedId] = useState(currentId);
  const search = useRef<HTMLInputElement>(null);
  const categories = [...new Set(assets.flatMap((asset) => asset.category ? [asset.category] : []))].sort();
  const words = query.toLowerCase().trim().split(/\s+/);
  const matches = assets.filter(({ id, name, category: assetCategory }) => {
    const text = `${id} ${name} ${assetCategory ?? ''}`.toLowerCase();
    return (!category || assetCategory === category) && words.every((word) => text.includes(word));
  });
  const selected = matches.find(({ id }) => id === selectedId) ?? matches[0];

  return (
    <Modal isOpen onClose={onClose} initialFocusRef={search} size="5xl" scrollBehavior="inside">
      <ModalOverlay />
      <ModalContent bg="editorPanelBg" color="editorText">
        <ModalHeader>{title}</ModalHeader>
        <ModalCloseButton />
        <ModalBody>
          <Grid templateColumns={{ base: 'minmax(0, 1fr)', md: 'minmax(0, 3fr) minmax(0, 2fr)' }} gap={4}>
            <VStack align="stretch" spacing={3} minW={0}>
              <Input ref={search} size="sm" aria-label="Search assets" placeholder="Search by name or category"
                value={query} onChange={({ target }) => setQuery(target.value)} />
              {categories.length > 1 && <Wrap spacing={1} aria-label="Asset categories">
                <Button size="xs" variant={category ? 'ghost' : 'solid'} aria-pressed={!category}
                  onClick={() => setCategory(undefined)}>All</Button>
                {categories.map((value) => <Button key={value} size="xs" aria-pressed={category === value}
                  variant={category === value ? 'solid' : 'ghost'} onClick={() => setCategory(value)}>
                  {value.replaceAll('_', ' ')}
                </Button>)}
              </Wrap>}
              <Box maxH="min(50vh, 460px)" overflowY="auto" pr={1}>
                {matches.length === 0 && <Text role="status" color="editorMutedText" fontSize="sm">No matching assets.</Text>}
                <AssetGallery assets={matches} selectedId={selected?.id} loadThumbnail={loadThumbnail}
                  onSelect={({ id }) => setSelectedId(id)} />
              </Box>
            </VStack>
            <Box as="section" aria-label="Asset preview" h={{ base: '300px', md: '420px' }} minW={0}
              bg="editorWorkspaceBg" borderWidth="1px" borderColor="editorShellBorder" borderRadius="md">
              {selected ? renderPreview(selected) :
                <Text p={3} color="editorMutedText" fontSize="sm">No asset to preview.</Text>}
            </Box>
          </Grid>
        </ModalBody>
        <ModalFooter gap={2}>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button colorScheme="teal" isDisabled={!selected} onClick={() => selected && onChoose(selected)}>
            {chooseLabel}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
