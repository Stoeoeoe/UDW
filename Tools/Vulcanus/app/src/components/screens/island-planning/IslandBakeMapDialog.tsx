import { loadBakedExtents } from '../../../lib/buildings/bakedExtents';
import { useMemo, useState } from 'react';
import {
  FormControl,
  Input,
  Modal,
  ModalContent,
  ModalOverlay,
  Select,
  SimpleGrid,
  Text,
  VStack,
} from '@chakra-ui/react';
import { resolveIslandBiome } from '../../../lib/biomes';
import {
  bakeIslandMap,
  islandBakeSuggestedPalette,
  islandBakeSurfaceOptions,
  islandBakeTerrainIds,
  type IslandBakePalette,
} from '../../../lib/islandMapBake';
import type { IslandCandidateResource } from '../../../lib/islandPlanningModel';
import { qualifyResourceId } from '../../../lib/resourceIds';
import { createLocationDocument } from '../../../lib/workspaceRouting';
import { useEditorStore } from '../../../store/useEditorStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { FieldLabel } from '../../common/Typography';
import { EntityFormDialog } from '../common/EntityFormDialog';

export function IslandBakeMapDialog({
  candidate,
  onClose,
}: {
  candidate: IslandCandidateResource;
  onClose: () => void;
}) {
  const tilesets = useEditorStore((state) => state.tilesets);
  const { specification, seed } = candidate.candidate.provenance;
  const [name, setName] = useState(`${specification.name} Seed ${seed}`);
  const baseTilesets = [...tilesets.values()].filter((tileset) => !tileset.baseTilesetId);
  const [tilesetId, setTilesetId] = useState(baseTilesets[0]?.id ?? '');
  const [overrides, setOverrides] = useState<IslandBakePalette>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { surfaces } = useMemo(() => islandBakeSurfaceOptions(candidate), [candidate]);
  const baseTileset = tilesets.get(tilesetId);
  const terrainIds = baseTileset ? islandBakeTerrainIds(baseTileset) : [];
  const palette: IslandBakePalette = {
    ...islandBakeSuggestedPalette(surfaces, terrainIds),
    ...overrides,
  };
  const unlinked = new Set(
    candidate.candidate.provenance.definitions.flatMap(({ id, placement, name }) =>
      placement.kind === 'population' &&
      !placement.asset &&
      candidate.candidate.instances.some(({ definition }) => definition === id)
        ? [name]
        : [],
    ),
  );
  async function bake() {
    const state = useEditorStore.getState();
    if (!baseTileset || !state.project || busy) return;
    setBusy(true);
    setError('');
    try {
      const localId = name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '');
      const id = qualifyResourceId(localId, state.project.idPrefix);
      const resolvedCandidate = {
        ...candidate,
        candidate: {
          ...candidate.candidate,
          provenance: {
            ...candidate.candidate.provenance,
            specification: resolveIslandBiome(
              candidate.candidate.provenance.specification,
              state.biomes,
            ),
          },
        },
      };
      const map = bakeIslandMap(resolvedCandidate, {
        id,
        name,
        baseTileset,
        palette,
        tileSize: state.project.tileSize,
        tilesets: state.tilesets,
        objects: state.objects,
        entityTypes: state.entityTypes,
        buildings: state.buildings,
        buildingExtents: await loadBakedExtents(state.buildings, state.project.idPrefix),
        terrainDefinition: state.layerDefinitions.find(({ type }) => type === 'terrain'),
      });
      const saved = await state.saveNewMap(map);
      if (useEditorStore.getState().projectPath !== state.projectPath) return;
      onClose();
      useWorkspaceStore.getState().openDocument(createLocationDocument(saved));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal isOpen onClose={onClose} closeOnEsc={!busy} closeOnOverlayClick={!busy} size="lg">
      <ModalOverlay />
      <ModalContent bg="transparent" boxShadow="none" aria-label="Bake island to map">
        <EntityFormDialog
          title="Bake island to map"
          description="Create an editable map with terrain tiles, landing anchors, roads and linked assets."
          onCancel={() => {
            if (!busy) onClose();
          }}
          onSubmit={() => void bake()}
          submitLabel={busy ? 'Baking…' : 'Bake and open map'}
          isSubmitDisabled={
            busy || !name.trim() || !baseTileset || surfaces.some(([surface]) => !palette[surface])
          }
          scrollable
        >
          <VStack align="stretch" spacing={3}>
            <FormControl>
              <FieldLabel htmlFor="island-bake-name">Map name</FieldLabel>
              <Input
                id="island-bake-name"
                size="sm"
                value={name}
                isDisabled={busy}
                onChange={(event) => setName(event.target.value)}
              />
            </FormControl>
            <FormControl>
              <FieldLabel htmlFor="island-bake-tileset">Base tileset</FieldLabel>
              <Select
                id="island-bake-tileset"
                size="sm"
                value={tilesetId}
                isDisabled={busy}
                onChange={(event) => {
                  setTilesetId(event.target.value);
                  setOverrides({});
                }}
              >
                <option value="">Choose a tileset</option>
                {baseTilesets.map((tileset) => (
                  <option key={tileset.id} value={tileset.id}>
                    {tileset.name}
                  </option>
                ))}
              </Select>
            </FormControl>
            {baseTileset && terrainIds.length > 0 ? (
              <SimpleGrid columns={2} spacing={3}>
                {surfaces.map(([surface, { label }]) => (
                  <FormControl key={surface}>
                    <FieldLabel htmlFor={`island-bake-${surface}`}>{label}</FieldLabel>
                    <Select
                      id={`island-bake-${surface}`}
                      size="sm"
                      value={palette[surface]}
                      isDisabled={busy}
                      onChange={(event) =>
                        setOverrides((previous) => ({ ...previous, [surface]: event.target.value }))
                      }
                    >
                      <option value="">Choose terrain</option>
                      {terrainIds.map((id) => (
                        <option key={id} value={id}>
                          {id.replaceAll('_', ' ')}
                        </option>
                      ))}
                    </Select>
                  </FormControl>
                ))}
              </SimpleGrid>
            ) : (
              <Text fontSize="sm" color="editorMutedText">
                Choose a tileset with authored terrain tiles to bake this island.
              </Text>
            )}
            {unlinked.size > 0 && (
              <Text fontSize="sm" color="editorMutedText">
                Features without a map asset will stay in the candidate. {[...unlinked].join(', ')}.
              </Text>
            )}
            {error && (
              <Text role="alert" color="red.300" fontSize="sm">
                {error}
              </Text>
            )}
          </VStack>
        </EntityFormDialog>
      </ModalContent>
    </Modal>
  );
}
