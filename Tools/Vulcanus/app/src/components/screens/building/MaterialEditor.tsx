import { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Button, Checkbox, HStack, Text, VStack } from '@chakra-ui/react';
import { FiExternalLink, FiFolder } from 'react-icons/fi';
import { useEditorStore } from '../../../store/useEditorStore';
import { useResolvedKitsStore } from '../../../store/useResolvedKitsStore';
import {
  MATERIAL_CATEGORIES, materialProblems, textureSizeProblem, type BuildingMaterial,
} from '../../../lib/buildings/buildingMaterial';
import { chooseMaterialTexture, loadKitImage } from '../../../lib/buildings/kitAssets';
import { buildBlenderMaterialLibrary } from '../../../lib/buildings/blenderMaterialLibrary';
import { appearanceSchema, type KitAppearance } from '../../../lib/buildings/kitAppearance';
import { fileSystem } from '../../../lib/fileSystem';
import type { Building } from '../../../types/building';
import { ResizableEditorLayout } from '../common/ResizableEditorLayout';
import { InspectorShell } from '../../common/InspectorShell';
import { CompactInput, CompactNumberInput, CompactSelect, Field, InlineNumberPair } from '../../common/Fields';
import { SectionLabel } from '../../common/Typography';
import { ArchitecturePreview } from './ArchitecturePreview';
import { SEASONS, SEASON_NAMES, type Season } from '../../../lib/seasons';

const categoryNames: Record<BuildingMaterial['category'], string> = {
  wall: 'Wall', roof: 'Roof', floor: 'Floor', structure: 'Structure (timber, stone trim)', ornament: 'Ornament',
};

/** Where the house sample lays the material: a kit finish slot, the roof, or every room's floor. */
type SampleSlot = 'roof' | 'floor' | 'wall' | 'gableFill' | 'frame' | 'cornerPost' | 'foundation' | 'trim' | 'lintel'
  | 'frieze' | 'wainscot';
const sampleSlots: Record<SampleSlot, string> = {
  roof: 'Roof', floor: 'Floors', wall: 'Exterior walls', gableFill: 'Gables', frame: 'Frame and wall beams',
  cornerPost: 'Corner posts', foundation: 'Foundation', trim: 'Sills and door surrounds', lintel: 'Window lintels',
  frieze: 'Frieze', wainscot: 'Inside wainscot',
};
const categorySlot: Record<BuildingMaterial['category'], SampleSlot> = {
  wall: 'wall', roof: 'roof', floor: 'floor', structure: 'frame', ornament: 'frieze',
};

export function MaterialEditor({ materialId }: { materialId: string }) {
  const material = useEditorStore((state) => state.materials.find((entry) => entry.id === materialId));
  return material ? <MaterialWorkspace key={materialId} material={material} /> : <Text p={6}>Material not found.</Text>;
}

/** The material's texture as drawn, reloaded whenever the file changes on disk. */
function useTexture(path: string) {
  const [state, setState] = useState<{ bitmap?: ImageBitmap; error?: string }>({});
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!('ipcRenderer' in window)) return;
    const onChanged = (_event: unknown, payload: { relativePath: string }) => {
      if (payload.relativePath === path) setVersion((value) => value + 1);
    };
    window.ipcRenderer.on('app:asset-changed', onChanged);
    return () => {
      window.ipcRenderer.off('app:asset-changed', onChanged);
    };
  }, [path]);
  useEffect(() => {
    setState({});
    if (!path) return;
    let active = true;
    let loaded: ImageBitmap | undefined;
    loadKitImage(path)
      .then((blob) => createImageBitmap(blob))
      .then((bitmap) => {
        loaded = bitmap;
        if (active) setState({ bitmap });
        else bitmap.close();
      })
      .catch((failure: unknown) => {
        if (active) setState({ error: failure instanceof Error ? failure.message : String(failure) });
      });
    return () => {
      active = false;
      loaded?.close();
    };
  }, [path, version]);
  return state;
}

/** Rebuilds Blender's copy of the saved library, for modelling kit pieces with the same materials. */
function BlenderLibrarySection() {
  const saved = useEditorStore((state) => state.savedMaterials);
  const resolved = useResolvedKitsStore((state) => state.kits);
  const [status, setStatus] = useState<{ busy?: boolean; built?: string; error?: string }>({});
  const build = async () => {
    setStatus({ busy: true });
    try {
      const kits = Object.values(resolved).flatMap((entry) => (entry.status === 'ready' ? [entry.kit] : []));
      setStatus({ built: await buildBlenderMaterialLibrary(Object.values(saved), kits) });
    } catch (failure) {
      setStatus({ error: failure instanceof Error ? failure.message : String(failure) });
    }
  };
  return (
    <>
      <SectionLabel>Blender</SectionLabel>
      <Text fontSize="xs" color="editorMutedText">
        Writes every saved material as an asset to a Blender library, listed in Blender's Asset Browser as Vulcanus
        materials, and installs the Vulcanus add-on, which adds Object › Vulcanus › Prepare for painting.
      </Text>
      <Button size="xs" alignSelf="start" isLoading={status.busy} onClick={build}>Update Blender library</Button>
      {status.built && <Text fontSize="xs">Updated {status.built}.</Text>}
      {status.error && <Text role="alert" color="editorDangerText" whiteSpace="pre-wrap">{status.error}</Text>}
    </>
  );
}

function MaterialWorkspace({ material }: { material: BuildingMaterial }) {
  const update = useEditorStore((state) => state.updateMaterial);
  const library = useEditorStore((state) => state.materials);
  const projectPath = useEditorStore((state) => state.projectPath);
  const texture = useTexture(material.texture);
  const [fileError, setFileError] = useState('');
  const set = (updates: Partial<BuildingMaterial>) => update(material.id, updates);
  const border = material.borderPixels ?? 0;
  const imageSize = texture.bitmap && ([texture.bitmap.width, texture.bitmap.height] as [number, number]);
  const sizeProblem = imageSize && textureSizeProblem(material, imageSize);
  const problems = [
    ...materialProblems(material, library),
    ...(texture.error ? [texture.error] : []),
    ...(sizeProblem ? [sizeProblem] : []),
  ];
  const fitTile = (size: [number, number], ring = border) =>
    set({ tilePixels: [size[0] - 2 * ring, size[1] - 2 * ring] });

  const chooseTexture = async () => {
    setFileError('');
    try {
      const path = projectPath && (await chooseMaterialTexture(projectPath));
      if (!path) return;
      // A new texture brings its own size: the tile is the image without the border.
      const bitmap = await createImageBitmap(await loadKitImage(path));
      set({ texture: path, tilePixels: [bitmap.width - 2 * border, bitmap.height - 2 * border] });
      bitmap.close();
    } catch (failure) {
      setFileError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  const openTexture = async () => {
    setFileError('');
    try {
      await fileSystem.openInDefaultApp(material.texture);
    } catch (failure) {
      setFileError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  const caps = library.filter(({ id, borderPixels }) => borderPixels && id !== material.id);

  const inspector = (
    <InspectorShell title="Material" subtitle={material.id}>
      <Field label="Name">
        <CompactInput value={material.name} onChange={(event) => set({ name: event.target.value })} />
      </Field>
      <Field label="Category" helperText="Kits offer a material for the finish slots of its category.">
        <CompactSelect
          aria-label="Category"
          value={material.category}
          onChange={(event) => set({ category: event.target.value as BuildingMaterial['category'] })}
        >
          {MATERIAL_CATEGORIES.map((category) => (
            <option key={category} value={category}>{categoryNames[category]}</option>
          ))}
        </CompactSelect>
      </Field>
      <Field label="Texture" helperText="A PNG or Aseprite file in this project. Saving it reloads the preview.">
        <VStack align="stretch" spacing={1}>
          <Text fontSize="xs" fontFamily="mono" noOfLines={1} title={material.texture}>
            {material.texture || 'None chosen'}
          </Text>
          <HStack>
            <Button size="xs" leftIcon={<FiFolder />} onClick={() => void chooseTexture()}>Choose…</Button>
            <Button size="xs" leftIcon={<FiExternalLink />} isDisabled={!material.texture}
              onClick={() => void openTexture()} title="Open the texture in the app your system uses for it, such as Aseprite">
              Open
            </Button>
          </HStack>
        </VStack>
      </Field>
      <SectionLabel>Seasons</SectionLabel>
      {SEASONS.map((season) => (
        <SeasonTexture key={season} material={material} season={season} imageSize={imageSize}
          onChange={(path) => {
            const seasons = { ...material.seasons, [season]: path };
            if (!path) delete seasons[season];
            set({ seasons: Object.keys(seasons).length ? seasons : undefined });
          }} />
      ))}
      <Field label="Repeating tile (pixels)" helperText="16 pixels make one tile.">
        <InlineNumberPair labels={['W', 'H']} values={material.tilePixels} min={1}
          onChange={(tilePixels) => set({ tilePixels })} />
      </Field>
      <Field label="Border ring (pixels)"
        helperText="Drawn border texels round the tile, laid along trim edges as a 9-slice; 0 for a plain repeat.">
        <CompactNumberInput aria-label="Border ring" min={0} max={8} value={border}
          onChange={(_, value) => {
            if (Number.isNaN(value)) return;
            const ring = Math.max(0, Math.round(value));
            // Keep the image's size: the border grows into the tile.
            set({
              borderPixels: ring || undefined,
              tilePixels: [material.tilePixels[0] + 2 * (border - ring), material.tilePixels[1] + 2 * (border - ring)],
            });
          }} />
      </Field>
      {sizeProblem && imageSize && (
        <Button size="xs" alignSelf="start" onClick={() => fitTile(imageSize)}>Fit the tile to the texture</Button>
      )}
      {material.category === 'roof' && (
        <>
          <SectionLabel>Roof</SectionLabel>
          <Field label="Surface wear" helperText="How the kit's roof wear weathers it.">
            <CompactSelect aria-label="Surface wear" value={material.roofWear ?? 'tile'}
              onChange={(event) => {
                const roofWear = event.target.value as NonNullable<BuildingMaterial['roofWear']>;
                set({ roofWear: roofWear === 'tile' ? undefined : roofWear });
              }}>
              <option value="tile">Tiles: chips and moss</option>
              <option value="mineral">Mineral: fine wear only</option>
              <option value="fiber">Fiber: faded strands</option>
            </CompactSelect>
          </Field>
          <Field label="Ridge cap" helperText="A bordered material the ridge caps are built from.">
            <CompactSelect aria-label="Ridge cap" value={material.ridgeCap ?? ''}
              onChange={(event) => set({ ridgeCap: event.target.value || undefined })}>
              <option value="">The roof itself</option>
              {caps.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </CompactSelect>
          </Field>
          <Field label="Ridge" helperText="How a level ridge is closed. Hips always take the cap.">
            <CompactSelect aria-label="Ridge" value={material.ridge ?? 'cap'}
              onChange={(event) => set({ ridge: event.target.value === 'saddle' ? 'saddle' : undefined })}>
              <option value="cap">Round cap</option>
              <option value="saddle">Thatched saddle</option>
            </CompactSelect>
          </Field>
          <Field label="Edges" helperText="How the verges and eaves are finished, in the kit's rake and eave materials.">
            <CompactSelect aria-label="Edges" value={material.edges ?? 'boards'}
              onChange={(event) => set({ edges: event.target.value === 'rolled' ? 'rolled' : undefined })}>
              <option value="boards">Boards</option>
              <option value="rolled">Rolled, as on thatch</option>
            </CompactSelect>
          </Field>
          <Checkbox size="sm" isChecked={material.verticalCourses ?? false}
            onChange={(event) => set({ verticalCourses: event.target.checked || undefined })}>
            Seams run vertically in the image
          </Checkbox>
          <Checkbox size="sm" isChecked={material.fallLine ?? false}
            onChange={(event) => set({ fallLine: event.target.checked || undefined })}>
            Courses run down every slope, a hip's sides too
          </Checkbox>
        </>
      )}
      {fileError && <Text role="alert" color="editorDangerText">{fileError}</Text>}
      {problems.length > 0 && <Text role="alert" color="editorDangerText">{problems.join(' ')}</Text>}
      <BlenderLibrarySection />
    </InspectorShell>
  );

  return (
    <ResizableEditorLayout
      viewportBackground={false}
      rightPanel={inspector}
      rightPanelDefaultSize={30}
      rightPanelMinSize={22}
      content={
        <VStack align="stretch" p={4} h="full" overflowY="auto" spacing={3}>
          <SectionLabel>Repeated</SectionLabel>
          {texture.bitmap && !sizeProblem ? (
            <TiledSwatch bitmap={texture.bitmap} material={material} />
          ) : (
            <Text fontSize="xs" color="editorMutedText">
              {material.texture ? 'The swatch shows once the texture fits the tile.' : 'Choose a texture to see it.'}
            </Text>
          )}
          {texture.bitmap && !sizeProblem && <HouseSample material={material} />}
        </VStack>
      }
    />
  );
}

/** The tile repeated 3 × 2 times at four times its size, then the whole image with its border. */
function TiledSwatch({ bitmap, material }: { bitmap: ImageBitmap; material: BuildingMaterial }) {
  const tiled = useRef<HTMLCanvasElement>(null);
  const whole = useRef<HTMLCanvasElement>(null);
  const [width, height] = material.tilePixels;
  const border = material.borderPixels ?? 0;
  useEffect(() => {
    // The canvases hold art pixels; their CSS size scales them up.
    const canvas = tiled.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    canvas.width = 3 * width;
    canvas.height = 2 * height;
    for (let x = 0; x < 3; x++)
      for (let y = 0; y < 2; y++)
        context.drawImage(bitmap, border, border, width, height, x * width, y * height, width, height);
    const image = whole.current;
    if (!image) return;
    image.width = bitmap.width;
    image.height = bitmap.height;
    image.getContext('2d')?.drawImage(bitmap, 0, 0);
  }, [bitmap, width, height, border]);
  return (
    <HStack align="start" spacing={4} wrap="wrap">
      <Box as="canvas" ref={tiled}
        w={`${12 * width}px`} h={`${8 * height}px`} sx={{ imageRendering: 'pixelated' }} aria-label="Repeated tile" />
      {border > 0 && (
        <VStack align="start" spacing={1}>
          <Box as="canvas" ref={whole}
            w={`${4 * bitmap.width}px`} h={`${4 * bitmap.height}px`} sx={{ imageRendering: 'pixelated' }}
            aria-label="Whole image with border" />
          <Text fontSize="xs" color="editorMutedText">With its {border}-pixel border</Text>
        </VStack>
      )}
    </HStack>
  );
}

/** A building of the project with this material laid where the author picks, in the kit's own light. */
function HouseSample({ material }: { material: BuildingMaterial }) {
  const buildings = useEditorStore((state) => state.buildings);
  const kits = useEditorStore((state) => state.buildingKits);
  const [houseId, setHouseId] = useState(buildings[0]?.id ?? '');
  const [slot, setSlot] = useState<SampleSlot>(categorySlot[material.category]);
  const house = buildings.find(({ id }) => id === houseId);
  const resolved = useResolvedKitsStore((state) => (house ? state.kits[house.kit] : undefined));
  const appearance = kits.find(({ id }) => id === house?.kit)?.appearance;
  const sample = useMemo(() => {
    if (!house || resolved?.status !== 'ready') return undefined;
    const look: KitAppearance = appearance ? appearanceSchema.parse(appearance) : resolved.kit.appearance;
    if (slot === 'roof' || slot === 'floor') {
      const building: Building = slot === 'roof'
        ? { ...house, roof: { ...house.roof, material: material.id } }
        : { ...house, floors: house.floors.map((floor) => ({
          ...floor, rooms: floor.rooms.map((room) => ({ ...room, floor: material.id })),
        })) };
      return { kit: { ...resolved.kit, appearance: look }, building };
    }
    return { kit: { ...resolved.kit, appearance: { ...look, pieces: { ...look.pieces, [slot]: material.id } } }, building: house };
  }, [house, resolved, appearance, slot, material.id]);
  if (!buildings.length) return null;
  return (
    <VStack align="stretch" spacing={2} flex="1" minH="64">
      <SectionLabel>On a building</SectionLabel>
      <HStack>
        <Field label="Building">
          <CompactSelect aria-label="Sample building" value={houseId} onChange={(event) => setHouseId(event.target.value)}>
            {buildings.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </CompactSelect>
        </Field>
        <Field label="Laid as">
          <CompactSelect aria-label="Laid as" value={slot} onChange={(event) => setSlot(event.target.value as SampleSlot)}>
            {(Object.keys(sampleSlots) as SampleSlot[]).map((key) => (
              <option key={key} value={key}>{sampleSlots[key]}</option>
            ))}
          </CompactSelect>
        </Field>
      </HStack>
      {resolved?.status === 'error' && <Text role="alert" color="editorDangerText">{resolved.error}</Text>}
      {sample && (
        <Box flex="1" minH="48">
          <ArchitecturePreview kit={sample.kit} building={sample.building} />
        </Box>
      )}
    </VStack>
  );
}

/**
 * The texture the material shows in one season, in place of its own, with a check that it has the same size.
 * `imageSize` is the size of the material's own texture.
 */
function SeasonTexture({ material, season, imageSize, onChange }: {
  material: BuildingMaterial; season: Season; imageSize?: [number, number]; onChange: (path: string | undefined) => void;
}) {
  const projectPath = useEditorStore((state) => state.projectPath);
  const path = material.seasons?.[season] ?? '';
  const texture = useTexture(path);
  const [fileError, setFileError] = useState('');
  const size = texture.bitmap && [texture.bitmap.width, texture.bitmap.height];
  const sizeProblem = size && imageSize && (size[0] !== imageSize[0] || size[1] !== imageSize[1])
    ? `The ${SEASON_NAMES[season].toLowerCase()} texture is ${size.join(' × ')} pixels; it needs the material's ${imageSize.join(' × ')}.`
    : undefined;
  const choose = async () => {
    setFileError('');
    try {
      const chosen = projectPath && (await chooseMaterialTexture(projectPath));
      if (chosen) onChange(chosen);
    } catch (failure) {
      setFileError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  return (
    <Field label={SEASON_NAMES[season]}>
      <VStack align="stretch" spacing={1}>
        <Text fontSize="xs" fontFamily="mono" noOfLines={1} title={path}>{path || "Shows the material's texture"}</Text>
        <HStack>
          <Button size="xs" leftIcon={<FiFolder />} onClick={() => void choose()}>Choose…</Button>
          <Button size="xs" isDisabled={!path} onClick={() => onChange(undefined)}>Clear</Button>
        </HStack>
        {[fileError, texture.error, sizeProblem].filter(Boolean).map((problem) => (
          <Text key={problem} role="alert" fontSize="xs" color="editorDangerText">{problem}</Text>
        ))}
      </VStack>
    </Field>
  );
}
