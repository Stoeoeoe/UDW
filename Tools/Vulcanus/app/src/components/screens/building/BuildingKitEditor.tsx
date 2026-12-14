import { useMemo, useState } from 'react';
import {
  Accordion, AccordionButton, AccordionIcon, AccordionItem, AccordionPanel, Box, Button, HStack, Text, VStack, useToast,
} from '@chakra-ui/react';
import { FiFolder } from 'react-icons/fi';
import { useEditorStore } from '../../../store/useEditorStore';
import { useResolvedKitsStore } from '../../../store/useResolvedKitsStore';
import { chooseKitManifest } from '../../../lib/buildings/kitAssets';
import { fileSystem } from '../../../lib/fileSystem';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import type { Building, BuildingKit } from '../../../types/building';
import { appearanceProblems, appearanceSchema, initialKitAppearance } from '../../../lib/buildings/kitAppearance';
import { ResizableEditorLayout } from '../common/ResizableEditorLayout';
import { InspectorShell } from '../../common/InspectorShell';
import { CompactInput, CompactSelect, Field } from '../../common/Fields';
import { SectionLabel } from '../../common/Typography';
import { ArchitecturePreview } from './ArchitecturePreview';
import { KitAppearanceControls } from './KitAppearanceControls';
import { KitRoomKindControls } from './KitRoomKindControls';
import { makeKitPropObjects } from './kitPropObjects';
import { kitPropSprites } from '../../../lib/buildings/kitProps';

export function BuildingKitEditor({ kitId }: { kitId: string }) {
  const kit = useEditorStore((state) => state.buildingKits.find((entry) => entry.id === kitId));
  return kit ? <KitWorkspace key={kitId} kit={kit} /> : <Text p={6}>Kit not found.</Text>;
}

function KitWorkspace({ kit }: { kit: BuildingKit }) {
  const update = useEditorStore((state) => state.updateBuildingKit);
  const projectPath = useEditorStore((state) => state.projectPath);
  const resolved = useResolvedKitsStore((state) => state.kits[kit.id]);
  const buildings = useEditorStore((state) => state.buildings);
  const assets = resolved?.status === 'ready' ? resolved.kit : undefined;
  const appearance = useMemo(
    () => assets && (kit.appearance ? appearanceSchema.parse(kit.appearance) : initialKitAppearance(assets)),
    [assets, kit.appearance],
  );
  const previewKit = useMemo(
    () => assets && appearance ? { ...assets, appearance } : undefined,
    [assets, appearance],
  );
  const errors = assets && appearance ? appearanceProblems(appearance, assets) : [];
  const [sourceError, setSourceError] = useState('');
  const objects = useEditorStore((state) => state.objects);
  const objectTags = useMemo(() => [...new Set(objects.flatMap(({ tags }) => tags ?? []))].sort(), [objects]);
  const toast = useToast();
  const [making, setMaking] = useState(false);
  const makeProps = async () => {
    setMaking(true);
    try {
      const count = await makeKitPropObjects(kit, previewKit!);
      toast({ title: `Made ${count} prop objects.`, status: 'success', duration: 3000 });
    } catch (failure) {
      toast({ title: 'Making prop objects failed', description: failure instanceof Error ? failure.message : String(failure),
        status: 'error', duration: null, isClosable: true });
    } finally {
      setMaking(false);
    }
  };
  const pieceExport = useResolvedKitsStore((state) => state.exports[kit.source]);
  const exportPieces = useResolvedKitsStore((state) => state.exportPieces);
  const [blenderError, setBlenderError] = useState('');
  const openPieces = async (blend: string) => {
    setBlenderError('');
    try {
      await fileSystem.openInBlender(blend);
    } catch (failure) {
      setBlenderError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  const choose = async () => {
    setSourceError('');
    try {
      const source = projectPath && (await chooseKitManifest(projectPath));
      if (source) update(kit.id, { source });
    } catch (error) {
      setSourceError(error instanceof Error ? error.message : String(error));
    }
  };

  const inspector = (
    <InspectorShell title="Kit" subtitle={kit.id}>
      <Field label="Name">
        <CompactInput
          value={kit.name}
          onChange={(event) => update(kit.id, { name: event.target.value })}
        />
      </Field>
      <Field label="Kit manifest" helperText="Choose a 3D kit manifest in this project.">
        <HStack>
          <Text fontSize="xs" fontFamily="mono" flex={1} noOfLines={1} title={kit.source}>
            {kit.source || 'None chosen'}
          </Text>
          <Button size="xs" leftIcon={<FiFolder />} onClick={choose}>
            Choose…
          </Button>
        </HStack>
      </Field>
      {sourceError && (
        <Text role="alert" color="editorDangerText">
          {sourceError}
        </Text>
      )}
      {assets?.blend && (
        <Field label="Pieces"
          helperText={`Modelled in ${assets.blend}. Saving it in Blender exports the pieces and measures them into the manifest. To paint a piece by hand, select it in Blender and use Object › Vulcanus › Prepare for painting.`}>
          <HStack>
            <Button size="xs" onClick={() => void openPieces(assets.blend!)}>Open in Blender</Button>
            <Button size="xs" onClick={() => void exportPieces(kit.source)} isLoading={pieceExport?.busy}>
              Export again
            </Button>
          </HStack>
        </Field>
      )}
      {pieceExport?.count !== undefined && !pieceExport.busy && (
        <Text fontSize="xs" color="editorMutedText">Exported {pieceExport.count} pieces from Blender.</Text>
      )}
      {(pieceExport?.error || blenderError) && (
        <Text role="alert" color="editorDangerText" whiteSpace="pre-wrap">{pieceExport?.error || blenderError}</Text>
      )}
      {errors.length > 0 && <Text role="alert" color="editorDangerText">{errors.join(' ')}</Text>}
      {previewKit && kitPropSprites(previewKit).length > 0 && (
        <Field label="Props">
          <Button size="xs" alignSelf="start" onClick={() => void makeProps()} isLoading={making} isDisabled={errors.length > 0}
            title="Make the kit's furniture and clutter objects to place on maps; making them again redraws them">
            Make prop objects
          </Button>
        </Field>
      )}
      {assets && appearance && (
        <KitAppearanceControls
          kit={assets}
          appearance={appearance}
          onChange={(next) => update(kit.id, { appearance: next })}
        />
      )}
      <Accordion allowToggle>
        <AccordionItem>
          <AccordionButton px={0} fontSize="sm">
            <Box flex={1} textAlign="left">Rooms</Box>
            <AccordionIcon />
          </AccordionButton>
          <AccordionPanel px={0}>
            <KitRoomKindControls kinds={kit.roomKinds ?? []} tags={objectTags}
              onChange={(roomKinds) => update(kit.id, { roomKinds })} />
          </AccordionPanel>
        </AccordionItem>
      </Accordion>
    </InspectorShell>
  );

  return (
    <ResizableEditorLayout
      viewportBackground={false}
      rightPanel={inspector}
      rightPanelDefaultSize={30}
      rightPanelMinSize={22}
      content={
        previewKit ? (
          <ArchitectureCatalog kit={previewKit} houses={buildings.filter(({ kit: id }) => id === kit.id)} />
        ) : resolved?.status === 'error' ? (
          <Text p={4} role="alert" color="editorDangerText">
            {resolved.error}
          </Text>
        ) : (
          <Text p={4} color="editorMutedText">
            Reading the kit…
          </Text>
        )
      }
    />
  );
}

function ArchitectureCatalog({ kit, houses }: { kit: ArchitectureKit; houses: Building[] }) {
  const [selected, setSelected] = useState('');
  const [houseId, setHouseId] = useState(houses[0]?.id ?? '');
  const house = houses.find(({ id }) => id === houseId);
  const piece = kit.geometry.find(({ id }) => id === selected) ?? kit.geometry[0];
  return (
    <VStack align="stretch" p={4} h="full" overflowY="auto">
      {houses.length > 0 && (
        <Field label="Preview house">
          <CompactSelect
            aria-label="Preview house"
            value={house?.id ?? ''}
            onChange={(event) => setHouseId(event.target.value)}
          >
            <option value="">Kit piece</option>
            {houses.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </CompactSelect>
        </Field>
      )}
      {!house && <Field label="Architecture piece">
        <CompactSelect
          aria-label="Architecture piece"
          value={piece?.id ?? ''}
          onChange={(event) => setSelected(event.target.value)}
        >
          {kit.geometry.map(({ id }) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </CompactSelect>
      </Field>}
      {(house || piece) && (
        <Box flex="1" minH="32">
          <ArchitecturePreview kit={kit} building={house} pieceId={piece?.id} />
        </Box>
      )}
      <SectionLabel>Materials</SectionLabel>
      <Text fontSize="xs">{kit.materials.map(({ id }) => id).join(', ')}</Text>
      <SectionLabel>Detail sprites</SectionLabel>
      <Text fontSize="xs">{kit.sprites.map(({ id }) => id).join(', ')}</Text>
    </VStack>
  );
}
