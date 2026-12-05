import { useState } from 'react';
import { Box, Button, HStack, Text, VStack } from '@chakra-ui/react';
import { FiFolder } from 'react-icons/fi';
import { useEditorStore } from '../../../store/useEditorStore';
import { useResolvedKitsStore } from '../../../store/useResolvedKitsStore';
import { chooseKitManifest } from '../../../lib/buildings/kitAssets';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import type { BuildingKit } from '../../../types/building';
import { ResizableEditorLayout } from '../common/ResizableEditorLayout';
import { InspectorShell } from '../../common/InspectorShell';
import { CompactInput, CompactSelect, Field } from '../../common/Fields';
import { SectionLabel } from '../../common/Typography';
import { ArchitecturePreview } from './ArchitecturePreview';

export function BuildingKitEditor({ kitId }: { kitId: string }) {
  const kit = useEditorStore((state) => state.buildingKits.find((entry) => entry.id === kitId));
  return kit ? <KitWorkspace key={kitId} kit={kit} /> : <Text p={6}>Kit not found.</Text>;
}

function KitWorkspace({ kit }: { kit: BuildingKit }) {
  const update = useEditorStore((state) => state.updateBuildingKit);
  const projectPath = useEditorStore((state) => state.projectPath);
  const resolved = useResolvedKitsStore((state) => state.kits[kit.id]);
  const [sourceError, setSourceError] = useState('');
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
    </InspectorShell>
  );

  return (
    <ResizableEditorLayout
      viewportBackground={false}
      rightPanel={inspector}
      rightPanelDefaultSize={30}
      rightPanelMinSize={22}
      content={
        resolved?.status === 'ready' ? (
          <ArchitectureCatalog kit={resolved.kit} />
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

function ArchitectureCatalog({ kit }: { kit: ArchitectureKit }) {
  const [selected, setSelected] = useState('');
  const piece = kit.geometry.find(({ id }) => id === selected) ?? kit.geometry[0];
  return (
    <VStack align="stretch" p={4} h="full" overflowY="auto">
      <Field label="Architecture piece">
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
      </Field>
      {piece && (
        <Box flex="1" minH="32">
          <ArchitecturePreview kit={kit} pieceId={piece.id} />
        </Box>
      )}
      <SectionLabel>Materials</SectionLabel>
      <Text fontSize="xs">{kit.materials.map(({ id }) => id).join(', ')}</Text>
      <SectionLabel>Detail sprites</SectionLabel>
      <Text fontSize="xs">{kit.sprites.map(({ id }) => id).join(', ')}</Text>
    </VStack>
  );
}
