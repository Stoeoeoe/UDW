import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Box, Button, ButtonGroup, Flex, HStack, Text, useToast } from '@chakra-ui/react';
import {
  FiChevronsUp,
  FiLogIn,
  FiMinusSquare,
  FiMousePointer,
  FiSquare,
  FiWind,
  FiZoomIn,
  FiZoomOut,
} from 'react-icons/fi';
import { useEditorStore } from '../../../store/useEditorStore';
import { useResolvedKitsStore } from '../../../store/useResolvedKitsStore';
import { buildingIssues } from '../../../store/slices/buildingSlice';
import { SplitEditorCanvas } from '../../common/SplitEditorCanvas';
import { ToolbarToggleButton } from '../../common/Toolbar';
import { EditorHeaderActions, EditorValidationStatus } from '../../common/EditorDocumentFrame';
import { ResizableEditorLayout } from '../common/ResizableEditorLayout';
import { PlanCanvas, type PlanSelection, type PlanTool } from './PlanCanvas';
import { MassingCanvas, type MassingTool } from './MassingCanvas';
import { MassingElevation } from './MassingElevation';
import { ArchitecturePreview } from './ArchitecturePreview';
import { bakeInterior } from './bakeInterior';
import { BuildingInspector } from './BuildingInspector';
import type { Building } from '../../../types/building';
import { floorName, floorPlan, withFloor } from '../../../lib/buildings/plan';
import { appearanceSchema } from '../../../lib/buildings/kitAppearance';
import { ROOF_CHOICES, roofChoice, roofFromChoice, withoutMassingItem } from '../../../lib/buildings/massingEdit';

const TOOLS: { tool: PlanTool; label: string; key: string; icon: React.ReactElement }[] = [
  { tool: 'select', label: 'Select (V)', key: 'v', icon: <FiMousePointer /> },
  { tool: 'wall', label: 'Draw wall (W)', key: 'w', icon: <FiSquare /> },
  { tool: 'erase', label: 'Erase wall (E)', key: 'e', icon: <FiMinusSquare /> },
  { tool: 'door', label: 'Door (D)', key: 'd', icon: <FiLogIn /> },
  { tool: 'window', label: 'Window (N)', key: 'n', icon: <FiWind /> },
  { tool: 'stairs', label: 'Stairs up (S)', key: 's', icon: <FiChevronsUp /> },
  { tool: 'courtyard', label: 'Draw courtyard (Y)', key: 'y', icon: <FiSquare /> },
  { tool: 'footprint', label: 'Paint footprint (F)', key: 'f', icon: <FiSquare /> },
  { tool: 'cut-footprint', label: 'Erase footprint (X)', key: 'x', icon: <FiMinusSquare /> },
];

const MASSING_TOOLS: { tool: MassingTool; label: string; key: string; icon: React.ReactElement }[] = [
  { tool: 'select', label: 'Select, move and resize (V)', key: 'v', icon: <FiMousePointer /> },
  { tool: 'block', label: 'Draw block (B)', key: 'b', icon: <FiSquare /> },
  { tool: 'hole', label: 'Draw hole (H)', key: 'h', icon: <FiMinusSquare /> },
  { tool: 'window', label: 'Window (N)', key: 'n', icon: <FiWind /> },
  { tool: 'door', label: 'Door (D)', key: 'd', icon: <FiLogIn /> },
];

/** Canvas zoom steps, in screen pixels per art pixel. */
const ZOOM_LEVELS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6];
const DEFAULT_ZOOM = 3;

/** Short roof names for the toolbar; each button's title gives the full name. */
const ROOF_BUTTON_LABELS: Record<string, string> = {
  flat: 'Flat', 'gable-x': 'Gable E–W', 'gable-y': 'Gable N–S', hip: 'Hip',
  'shed-south': 'Shed S', 'shed-north': 'Shed N', 'shed-east': 'Shed E', 'shed-west': 'Shed W',
};

export function BuildingEditor({ buildingId }: { buildingId: string }) {
  const building = useEditorStore((state) =>
    state.buildings.find((entry) => entry.id === buildingId),
  );
  return building ? (
    <BuildingWorkspace key={buildingId} building={building} />
  ) : (
    <Text p={6}>Building not found.</Text>
  );
}

function BuildingWorkspace({ building }: { building: Building }) {
  const update = useEditorStore((state) => state.updateBuilding);
  const kits = useEditorStore((state) => state.buildingKits);
  const resolved = useResolvedKitsStore((state) => state.kits[building.kit]);
  const appearance = kits.find(({ id }) => id === building.kit)?.appearance;
  const kit = useMemo(
    () => resolved?.status === 'ready'
      ? appearance ? { ...resolved.kit, appearance: appearanceSchema.parse(appearance) } : resolved.kit
      : null,
    [resolved, appearance],
  );
  const [tool, setTool] = useState<PlanTool>('select');
  const [massingTool, setMassingTool] = useState<MassingTool>('select');
  const [scale, setScale] = useState(DEFAULT_ZOOM);
  const canvasArea = useRef<HTMLDivElement>(null);
  const fittedView = useRef<string | null>(null);
  const [selection, setSelection] = useState<PlanSelection>(null);
  const [shownFloor, setFloor] = useState(0);
  const [view, setView] = useState<'plan' | 'massing'>('plan');
  const massingView = view === 'massing' && building.massing;
  const showView = (next: typeof view) => {
    setView(next);
    setSelection(null);
  };
  // Opening a building or switching views zooms out toward the pane's size: twice the zoom that would fit it all,
  // up to the default zoom.
  useLayoutEffect(() => {
    const area = canvasArea.current!;
    // Before layout, such as in a hidden pane, there is nothing to fit.
    if (fittedView.current === view || !area.clientWidth || !area.clientHeight) return;
    fittedView.current = view;
    const room = Math.min(area.clientWidth / area.scrollWidth, area.clientHeight / area.scrollHeight);
    setScale(ZOOM_LEVELS.filter((level) => level <= Math.min(DEFAULT_ZOOM, 2 * scale * room)).at(-1) ?? ZOOM_LEVELS[0]);
  }, [view, scale]);
  const selectedBlock = massingView && selection?.kind === 'block'
    ? massingView.blocks.find(({ id }) => id === selection.id) : undefined;
  const tools = TOOLS.filter(({ tool }) => building.massing
    ? tool !== 'courtyard' : tool !== 'footprint' && tool !== 'cut-footprint');
  // Undo can take away the floor being shown.
  const floor = Math.min(shownFloor, building.floors.length - 1);
  const issues = useMemo(
    () => buildingIssues(building, kits, resolved),
    [building, kits, resolved],
  );
  const defaultFloor = kit?.floors[0] ?? building.floors[0].rooms[0]?.floor ?? '';
  const toast = useToast();
  const [baking, setBaking] = useState(false);
  const bake = async () => {
    setBaking(true);
    try {
      const mapId = await bakeInterior(building, kit!);
      toast({ title: `Baked the interior into ${mapId}.`, status: 'success', duration: 3000 });
    } catch (failure) {
      toast({ title: 'Bake failed', description: failure instanceof Error ? failure.message : String(failure),
        status: 'error', duration: null, isClosable: true });
    } finally {
      setBaking(false);
    }
  };
  const change = (next: Building) => update(building.id, next);
  const shownPlan = floorPlan(building, floor);
  const showFloor = (index: number) => {
    setFloor(index);
    setSelection(null);
  };
  const addFloor = () => {
    const top = building.floors.length - 1;
    const room = { id: 'room-1', at: { x: 1, y: 1 }, name: 'Room', floor: defaultFloor };
    change({
      ...building,
      floors: [...building.floors, { innerWalls: [], rooms: [room], openings: [],
        ...(building.massing ? { footprint: [{ x: 0, y: 0, width: building.width, depth: building.depth }] } : {}) }],
    });
    showFloor(top + 1);
  };
  const removeTopFloor = () => {
    const top = building.floors.length - 1;
    if (!confirm(`Remove ${floorName(top).toLowerCase()} and everything on it?`)) return;
    // The floor below loses its stairs up, which would lead nowhere.
    const below = { ...building.floors[top - 1], stairsUp: undefined };
    change({ ...building, floors: [...building.floors.slice(0, top - 1), below] });
    showFloor(Math.min(floor, top - 1));
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.target !== event.currentTarget) return; // Typing in a field.
    if (massingView) {
      const shortcut = MASSING_TOOLS.find((entry) => entry.key === event.key.toLowerCase());
      if (shortcut && !event.ctrlKey && !event.metaKey) setMassingTool(shortcut.tool);
      if (event.key === 'Delete' && selection && 'id' in selection) {
        const next = withoutMassingItem(building, selection.kind, selection.id);
        if (next) {
          change(next);
          setSelection(null);
        }
      }
      return;
    }
    const shortcut = tools.find((entry) => entry.key === event.key.toLowerCase());
    if (shortcut && !event.ctrlKey && !event.metaKey) setTool(shortcut.tool);
    if (event.key === 'Delete' && selection?.kind === 'opening') {
      const openings = shownPlan.openings.filter((o) => o.id !== selection.id);
      change(withFloor(building, floor, { ...shownPlan, openings }));
      setSelection(null);
    }
  };

  const plan = (
    <Flex direction="column" h="full" tabIndex={0} onKeyDown={onKeyDown} outline="none">
      <HStack px={4} pt={3} spacing={2}>
        {building.massing && (
          <ButtonGroup size="xs" isAttached variant="outline">
            <Button isActive={view === 'plan'} onClick={() => showView('plan')}>Interior plan</Button>
            <Button isActive={view === 'massing'} onClick={() => showView('massing')}>Exterior massing</Button>
          </ButtonGroup>
        )}
        {!massingView && <>
        <ButtonGroup size="xs" isAttached variant="outline">
          {building.floors.map((_, index) => (
            <Button key={index} isActive={index === floor} onClick={() => showFloor(index)}>
              {floorName(index)}
            </Button>
          ))}
        </ButtonGroup>
        <Button size="xs" variant="ghost" onClick={addFloor}>
          Add floor
        </Button>
        {building.floors.length > 1 && (
          <Button size="xs" variant="ghost" onClick={removeTopFloor}>
            Remove top floor
          </Button>
        )}
        </>}
        <Box flex={1} />
        <Button size="xs" variant="outline" onClick={() => void bake()} isLoading={baking}
          isDisabled={!kit || issues.length > 0}
          title={building.interiorMapId ? 'Rebake the baked floors and walls of the interior map' :
            'Create the interior map from the plan'}>
          Bake interior
        </Button>
      </HStack>
      <HStack px={4} pt={2} spacing={1}>
        {massingView && MASSING_TOOLS.map((entry) => (
          <ToolbarToggleButton
            key={entry.tool}
            label={entry.label}
            icon={entry.icon}
            isActive={massingTool === entry.tool}
            onClick={() => setMassingTool(entry.tool)}
          />
        ))}
        {!massingView && tools.map((entry) => (
          <ToolbarToggleButton
            key={entry.tool}
            label={entry.label}
            icon={entry.icon}
            isActive={tool === entry.tool}
            onClick={() => setTool(entry.tool)}
          />
        ))}
        {selectedBlock && (
          <ButtonGroup size="xs" isAttached variant="outline" ml={2}>
            {ROOF_CHOICES.map(({ value, label, kind }) => (
              <Button key={value} title={label} isActive={roofChoice(selectedBlock.roof) === value}
                isDisabled={!!kit && !kit.appearance.roof.kinds.includes(kind)}
                onClick={() => change({ ...building, massing: { ...massingView!, blocks: massingView!.blocks.map((block) =>
                  block === selectedBlock ? { ...block, roof: roofFromChoice(block.roof, value) } : block) } })}>
                {ROOF_BUTTON_LABELS[value]}
              </Button>
            ))}
          </ButtonGroup>
        )}
        <Box flex={1} />
        <ToolbarToggleButton
          label="Zoom out"
          icon={<FiZoomOut />}
          isDisabled={scale <= ZOOM_LEVELS[0]}
          onClick={() => setScale(ZOOM_LEVELS.filter((level) => level < scale).at(-1)!)}
        />
        <ToolbarToggleButton
          label="Zoom in"
          icon={<FiZoomIn />}
          isDisabled={scale >= ZOOM_LEVELS.at(-1)!}
          onClick={() => setScale(ZOOM_LEVELS.find((level) => level > scale)!)}
        />
      </HStack>
      <Box ref={canvasArea} flex={1} overflow="auto">
        {massingView ? (
          <>
            <MassingCanvas
              building={building}
              tool={massingTool}
              scale={scale}
              selection={selection}
              onSelect={setSelection}
              onChange={(massing) => change({ ...building, massing })}
            />
            {kit ? (
              <MassingElevation
                building={building}
                kit={kit}
                scale={scale}
                selection={selection}
                onSelect={setSelection}
                onChange={(massing) => change({ ...building, massing })}
              />
            ) : (
              <Text px={4} fontSize="xs" color="editorMutedText">The elevation needs the building's kit to know its storey height.</Text>
            )}
          </>
        ) : <PlanCanvas
          building={building}
          floor={floor}
          issues={issues}
          tool={tool}
          scale={scale}
          selection={selection}
          defaultFloor={defaultFloor}
          onChange={change}
          onSelect={setSelection}
        />}
      </Box>
    </Flex>
  );

  return (
    <>
      <EditorHeaderActions>
        <EditorValidationStatus
          errors={issues.map((issue) => issue.message)}
          onClick={() => setSelection(null)}
        />
      </EditorHeaderActions>
      <ResizableEditorLayout
        viewportBackground={false}
        rightPanelDefaultSize={26}
        rightPanelMinSize={20}
        content={
          <SplitEditorCanvas
            primary={plan}
            preview={
              kit ? (
                <ArchitecturePreview building={building} kit={kit} floor={floor} />
              ) : (
                <Text p={4} color="editorMutedText">
                  {resolved?.status === 'loading'
                    ? 'Reading the kit…'
                    : 'Choose a 3D kit to preview the building.'}
                </Text>
              )
            }
            primaryLabel={massingView ? 'Massing' : 'Plan'}
            previewLabel="Preview"
          />
        }
        rightPanel={
          <BuildingInspector
            building={building}
            floor={floor}
            kits={kits}
            kit={kit}
            issues={issues}
            selection={selection}
            defaultFloor={defaultFloor}
            onChange={change}
            onSelect={setSelection}
          />
        }
      />
    </>
  );
}
