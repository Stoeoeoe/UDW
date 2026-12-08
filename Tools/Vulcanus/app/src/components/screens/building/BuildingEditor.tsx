import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Box, Button, ButtonGroup, Flex, Text, useToast } from '@chakra-ui/react';
import { FiMinus, FiMousePointer, FiPlus, FiZoomIn, FiZoomOut } from 'react-icons/fi';
import {
  TbBorderOuter, TbBrush, TbDoor, TbEraser, TbSquareOff, TbSquarePlus, TbSquareRoundedMinus, TbStairsUp, TbWall, TbWindow,
} from 'react-icons/tb';
import { useEditorStore } from '../../../store/useEditorStore';
import { useResolvedKitsStore } from '../../../store/useResolvedKitsStore';
import { buildingIssues } from '../../../store/slices/buildingSlice';
import { SplitEditorCanvas } from '../../common/SplitEditorCanvas';
import { MassingView3D } from './MassingView3D';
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
import { withoutMassingItem } from '../../../lib/buildings/massingEdit';

const TOOLS: { tool: PlanTool; label: string; key: string; icon: React.ReactElement }[] = [
  { tool: 'select', label: 'Select (V)', key: 'v', icon: <FiMousePointer /> },
  { tool: 'wall', label: 'Draw wall (W)', key: 'w', icon: <TbWall /> },
  { tool: 'erase', label: 'Erase wall (E)', key: 'e', icon: <TbEraser /> },
  { tool: 'door', label: 'Door (D)', key: 'd', icon: <TbDoor /> },
  { tool: 'window', label: 'Window (N)', key: 'n', icon: <TbWindow /> },
  { tool: 'stairs', label: 'Stairs up (S)', key: 's', icon: <TbStairsUp /> },
  { tool: 'courtyard', label: 'Draw courtyard (Y)', key: 'y', icon: <TbBorderOuter /> },
  { tool: 'footprint', label: 'Paint footprint (F)', key: 'f', icon: <TbBrush /> },
  { tool: 'cut-footprint', label: 'Erase footprint (X)', key: 'x', icon: <TbSquareOff /> },
];

const MASSING_TOOLS: { tool: MassingTool; label: string; key: string; icon: React.ReactElement }[] = [
  { tool: 'select', label: 'Select, move and resize (V)', key: 'v', icon: <FiMousePointer /> },
  { tool: 'block', label: 'Draw block (B)', key: 'b', icon: <TbSquarePlus /> },
  { tool: 'hole', label: 'Draw hole (H)', key: 'h', icon: <TbSquareRoundedMinus /> },
  { tool: 'window', label: 'Window (N)', key: 'n', icon: <TbWindow /> },
  { tool: 'door', label: 'Door (D)', key: 'd', icon: <TbDoor /> },
];

/** Canvas zoom steps, in screen pixels per art pixel. */
const ZOOM_LEVELS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6];
const DEFAULT_ZOOM = 3;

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
  // The split view rebuilds the canvas pane when it switches between stacked and side by side, so the fit follows
  // whichever element is mounted.
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const stopFitting = useRef(() => {});
  const [selection, setSelection] = useState<PlanSelection>(null);
  const [shownFloor, setFloor] = useState(0);
  const [view, setView] = useState<'plan' | 'massing'>('plan');
  const [massingIn3D, setMassingIn3D] = useState(false);
  const massingView = view === 'massing' && building.massing;
  const showView = (next: typeof view, in3D = massingIn3D) => {
    setView(next);
    setMassingIn3D(in3D);
    setSelection(null);
  };
  // Opening a building or switching views zooms to fit it all in the pane, up to the default zoom. It fits again as the pane settles into its size, until the user zooms.
  const shownScale = useRef(scale);
  shownScale.current = scale;
  useLayoutEffect(() => {
    if (!area) return;
    let zoomedByUser = false;
    const fit = () => {
      const canvases = [...area.querySelectorAll('canvas')];
      // Before layout, such as in a hidden pane, there is nothing to fit.
      if (zoomedByUser || !area.offsetWidth || !area.offsetHeight || !canvases.length) return;
      const origin = area.getBoundingClientRect();
      const right = Math.max(...canvases.map((canvas) => canvas.getBoundingClientRect().right)) - origin.left + area.scrollLeft;
      const bottom = Math.max(...canvases.map((canvas) => canvas.getBoundingClientRect().bottom)) - origin.top + area.scrollTop;
      const fits = shownScale.current * Math.min(area.offsetWidth / right, area.offsetHeight / bottom);
      setScale(ZOOM_LEVELS.filter((level) => level <= Math.min(DEFAULT_ZOOM, fits)).at(-1) ?? ZOOM_LEVELS[0]);
    };
    fit();
    // The border box, unlike the client box, keeps its size as scrollbars come and go with the zoom.
    const observer = new ResizeObserver(fit);
    observer.observe(area, { box: 'border-box' });
    stopFitting.current = () => { zoomedByUser = true; };
    return () => observer.disconnect();
  }, [view, area]);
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
      {/* A narrow pane wraps the buttons onto more lines rather than squeezing them. */}
      <Flex px={4} pt={3} gap={2} wrap="wrap" align="center">
        {building.massing && (
          <ButtonGroup size="xs" isAttached variant="outline">
            <Button isActive={view === 'plan'} onClick={() => showView('plan')}>Interior</Button>
            <Button isActive={view === 'massing' && !massingIn3D} onClick={() => showView('massing', false)}>Exterior</Button>
            <Button isActive={view === 'massing' && massingIn3D} isDisabled={!kit} onClick={() => showView('massing', true)}>
              Exterior 3D
            </Button>
          </ButtonGroup>
        )}
        {!massingView && (
          <Flex align="center" gap={1}>
            <ButtonGroup size="xs" isAttached variant="outline">
              {building.floors.map((_, index) => (
                <Button key={index} isActive={index === floor} onClick={() => showFloor(index)}>
                  {floorName(index)}
                </Button>
              ))}
            </ButtonGroup>
            <ToolbarToggleButton label="Add floor" icon={<FiPlus />} onClick={addFloor} />
            {building.floors.length > 1 && (
              <ToolbarToggleButton label="Remove top floor" icon={<FiMinus />} onClick={removeTopFloor} />
            )}
          </Flex>
        )}
      </Flex>
      <Flex px={4} pt={2} gap={1} wrap="wrap" align="center">
        {(massingView ? MASSING_TOOLS : tools).map((entry) => (
          <ToolbarToggleButton
            key={entry.tool}
            label={entry.label}
            icon={entry.icon}
            isActive={(massingView ? massingTool : tool) === entry.tool}
            onClick={() => massingView ? setMassingTool(entry.tool as MassingTool) : setTool(entry.tool as PlanTool)}
          />
        ))}
        <Box flex={1} />
        {!(massingView && massingIn3D) && <>
        <ToolbarToggleButton
          label="Zoom out"
          icon={<FiZoomOut />}
          isDisabled={scale <= ZOOM_LEVELS[0]}
          onClick={() => {
            stopFitting.current();
            setScale(ZOOM_LEVELS.filter((level) => level < scale).at(-1)!);
          }}
        />
        <ToolbarToggleButton
          label="Zoom in"
          icon={<FiZoomIn />}
          isDisabled={scale >= ZOOM_LEVELS.at(-1)!}
          onClick={() => {
            stopFitting.current();
            setScale(ZOOM_LEVELS.find((level) => level > scale)!);
          }}
        />
        </>}
      </Flex>
      <Box ref={setArea} flex={1} overflow="auto">
        {massingView && massingIn3D && kit ? (
          <MassingView3D building={building} kit={kit} tool={massingTool} selection={selection} onSelect={setSelection}
            onChange={(massing) => change({ ...building, massing })} />
        ) : massingView ? (
          <>
            <MassingCanvas
              building={building}
              tool={massingTool}
              scale={scale}
              selection={selection}
              onSelect={setSelection}
              onChange={(massing) => change({ ...building, massing })}
            />
            {kit && (
              <MassingElevation
                building={building}
                kit={kit}
                scale={scale}
                selection={selection}
                onSelect={setSelection}
                onChange={(massing) => change({ ...building, massing })}
              />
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
        <Button size="sm" variant="outline" onClick={() => void bake()} isLoading={baking}
          isDisabled={!kit || issues.length > 0}
          title={building.interiorMapId ? 'Rebake the baked floors and walls of the interior map' :
            'Create the interior map from the plan'}>
          Bake interior
        </Button>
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
