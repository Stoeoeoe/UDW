import { useEffect, useRef, useState } from 'react';
import { Box, Button, Flex, Input, SimpleGrid, Stack, Text } from '@chakra-ui/react';
import { fileSystem } from '../../../lib/fileSystem';

import { isTerrainProjectAsset } from '../../../lib/terrainPalette';

function useProjectAsset(path: string) {
  const [asset, setAsset] = useState<{ path: string; url?: string; error?: string }>();
  useEffect(() => {
    if (!path) return;
    if (!isTerrainProjectAsset(path)) {
      setAsset({ path, error: 'Choose an asset in this Vulcanus project.' });
      return;
    }
    let active = true;
    let url: string | undefined;
    fileSystem.loadAsset(path).then((blob) => {
      if (!active) return;
      url = URL.createObjectURL(blob);
      setAsset({ path, url });
    }).catch((error) => {
      if (active) setAsset({ path, error: String(error) });
    });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);
  return asset?.path === path ? asset : undefined;
}

export function TerrainAssetPicker({ path, label, accept, onChange }: {
  path: string;
  label: string;
  accept: string;
  onChange: (path: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const choose = async (file?: File) => {
    if (!file) return;
    setSaving(true);
    setError('');
    try {
      const allowed = accept.split(',');
      if (!allowed.some((suffix) => file.name.toLowerCase().endsWith(suffix)))
        throw new Error(`Choose a file ending in ${allowed.join(' or ')}.`);
      const name = file.name.replace(/[^a-zA-Z0-9._-]/g, '-');
      onChange(await fileSystem.saveAsset(`${crypto.randomUUID()}-${name}`, file, 'terrain'));
    } catch (error) {
      setError(String(error));
    } finally {
      if (input.current) input.current.value = '';
      setSaving(false);
    }
  };
  return (
    <Stack spacing={1}>
      <Flex align="center" gap={3} wrap="wrap">
        <Button size="xs" variant="outline" isLoading={saving} onClick={() => input.current?.click()}>
          {path ? 'Replace' : 'Import'} {label}
        </Button>
        <Text fontSize="xs" color="editorMutedText" title={path}>{path.split('/').at(-1)?.replace(/^[\da-f-]{36}-/i, '')}</Text>
        <input ref={input} type="file" accept={accept} hidden onChange={(event) => void choose(event.target.files?.[0])} />
      </Flex>
      {error && <Text fontSize="xs" role="alert">{error}</Text>}
    </Stack>
  );
}

export function TerrainAudio({ path, label, volume = 1, onChange }: {
  path: string; label: string; volume?: number; onChange: (path: string) => void;
}) {
  const asset = useProjectAsset(path);
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (audio.current) audio.current.volume = Math.max(0, Math.min(1, volume));
  }, [asset?.url, volume]);
  return (
    <Stack spacing={2} minW={0}>
      <TerrainAssetPicker path={path} label={label} accept=".wav,.ogg,.mp3" onChange={onChange} />
      {asset?.url && <audio ref={audio} aria-label={label} controls preload="none" src={asset.url} style={{ width: '100%' }} />}
      {asset?.error && <Text fontSize="xs" role="alert">{asset.error}</Text>}
    </Stack>
  );
}

export function TerrainStrip({ path, weights, names, stamps, onArt, onWeights }: {
  path: string;
  weights?: number[];
  names?: string[];
  stamps?: boolean;
  onArt: (path: string) => void;
  onWeights: (weights: number[], names: string[]) => void;
}) {
  const asset = useProjectAsset(path);
  const [size, setSize] = useState<{ url: string; width: number; height: number }>();
  const [selected, setSelected] = useState(0);
  useEffect(() => {
    if (!asset?.url) return;
    const url = asset.url;
    const image = new Image();
    image.onload = () => setSize({ url, width: image.width, height: image.height });
    image.src = url;
    return () => { image.onload = null; };
  }, [asset?.url]);
  const image = size?.url === asset?.url ? size : undefined;
  const count = image && (stamps || image.height === 16) ? image.width / image.height : 0;
  const active = Math.min(selected, count - 1);
  const choices = Array.from({ length: Number.isInteger(count) ? count : 0 }, (_, i) => weights?.[i] ?? 1);
  const labels = choices.map((_, i) => names?.[i] ?? `Stamp ${i + 1}`);
  const total = choices.reduce((sum, weight) => sum + weight, 0);
  const chance = (weight: number) => total > 0 ? `${Number((100 * weight / total).toFixed(1))}%` : '0%';
  return (
    <Stack spacing={3}>
      <TerrainAssetPicker path={path} label={stamps ? 'stamp strip' : 'tile strip'} accept=".png" onChange={onArt} />
      {asset?.error && <Text fontSize="sm" role="alert">{asset.error}</Text>}
      {image && choices.length === 0 && <Text fontSize="sm" role="alert">Use a single row of square cells{stamps ? '.' : ', 16 pixels tall.'}</Text>}
      {choices.length > 0 && (
        <Flex direction={{ base: 'column', lg: 'row' }} gap={4} align="start">
          <SimpleGrid columns={{ base: 3, xl: 6 }} gap={2} p={3} bg="editorCanvasBg" borderWidth="1px" borderColor="editorShellBorder">
            {choices.map((weight, i) => (
              <Button key={i} aria-label={stamps ? labels[i] : `Tile ${i + 1}`} aria-pressed={active === i} p={2} h="auto"
                variant={active === i ? 'solid' : 'ghost'} onClick={() => setSelected(i)}>
                <Stack spacing={1} align="center">
                  <Box w="48px" h="48px" bgImage={`url("${asset?.url}")`} bgSize={`${48 * choices.length}px 48px`}
                    bgPosition={`-${48 * i}px 0`} bgRepeat="no-repeat" style={{ imageRendering: 'pixelated' }} />
                  <Text fontSize="xs">{chance(weight)}</Text>
                </Stack>
              </Button>
            ))}
          </SimpleGrid>
          <Stack minW="130px" spacing={2}>
            <Text fontSize="sm" fontWeight="semibold">{stamps ? 'Selected stamp' : `Tile ${active + 1}`}</Text>
            {stamps && <Input size="sm" aria-label="Decoration name" value={labels[active]} onChange={(event) =>
              onWeights(choices, labels.map((label, i) => i === active ? event.target.value : label))} />}
            <label>
              <Text fontSize="xs">Frequency weight</Text>
              <Input size="sm" type="number" min={0} max={100} step={1} value={choices[active]}
                onChange={(event) => onWeights(choices.map((weight, i) => i === active ? Number(event.target.value) : weight), labels)} />
            </label>
          </Stack>
        </Flex>
      )}
    </Stack>
  );
}
