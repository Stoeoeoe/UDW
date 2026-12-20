import { useMemo } from 'react';
import { Checkbox, HStack, Text, VStack } from '@chakra-ui/react';
import { useEditorStore } from '../../../store/useEditorStore';
import { objectSize, objectTilesFromSheet, projectTags } from '../../../lib/objects';
import { ResizableEditorLayout } from '../common/ResizableEditorLayout';
import { InspectorShell } from '../../common/InspectorShell';
import { CompactInput, CompactNumberInput, CompactSelect, CompactTextarea, Field } from '../../common/Fields';
import { CaptionText, SectionLabel } from '../../common/Typography';
import { TagsField } from '../../common/TagsField';
import { ObjectPreview, ObjectSheetPicker } from './ObjectCanvases';
import { isSeasonTwin } from '../../../lib/seasons';
import {
  DEFAULT_LIGHT_COLOR,
  DEFAULT_LIGHT_RADIUS,
  type ObjectDefinition,
  type ObjectLight,
} from '../../../types/object';

export function ObjectEditor({ objectId }: { objectId: string }) {
  const object = useEditorStore((state) => state.objects.find((entry) => entry.id === objectId));
  return object ? (
    <ObjectWorkspace key={objectId} object={object} />
  ) : (
    <Text p={6}>Object not found.</Text>
  );
}

function ObjectWorkspace({ object }: { object: ObjectDefinition }) {
  const update = useEditorStore((state) => state.updateObject);
  const tilesets = useEditorStore((state) => state.tilesets);
  const objects = useEditorStore((state) => state.objects);
  const sprites = useEditorStore((state) => state.loadedSprites);
  const tileSize = useEditorStore((state) => state.project?.tileSize ?? 16);
  const tileset = tilesets.get(object.tilesetId);
  const sprite = tileset ? sprites.get(tileset.spriteSheet) : undefined;
  const size = objectSize(object.tiles);
  const suggestions = useMemo(() => projectTags(objects, tilesets.values()), [objects, tilesets]);
  const light = object.light;
  const setLight = (change: Partial<ObjectLight>) =>
    light && update(object.id, { light: { ...light, ...change } });
  const selected = useMemo(
    () => new Set(object.tiles.map((tile) => tile.tileIndex)),
    [object.tiles],
  );

  const content = (
    <VStack align="stretch" spacing={5} p={6} h="full" overflowY="auto" bg="editorCanvasBg">
      <VStack align="stretch" spacing={2}>
        <SectionLabel>Object</SectionLabel>
        {tileset && sprite && object.tiles.length ? (
          <ObjectPreview
            tiles={object.tiles}
            tileset={tileset}
            sprite={sprite}
            tileSize={tileSize}
            light={light}
            onPlaceLight={(x, y) => setLight({ x, y })}
          />
        ) : (
          <CaptionText>Pick the object's tiles on the sheet below.</CaptionText>
        )}
      </VStack>
      <VStack align="stretch" spacing={2}>
        <SectionLabel>{tileset ? tileset.name : 'Tileset'}</SectionLabel>
        <CaptionText>
          Drag over the sheet to choose the object's tiles. Hold Shift to add to them, or
          Shift-click a chosen tile to remove it.
        </CaptionText>
        {!tileset ? (
          <Text role="alert" color="editorDangerText">
            Tileset {object.tilesetId} is not in the project.
          </Text>
        ) : !sprite ? (
          <Text color="editorMutedText">Loading the sheet…</Text>
        ) : (
          <ObjectSheetPicker
            tileset={tileset}
            sprite={sprite}
            tileSize={tileSize}
            selected={selected}
            onChange={(indices) =>
              update(object.id, { tiles: objectTilesFromSheet(indices, tileset.columns) })
            }
          />
        )}
      </VStack>
    </VStack>
  );

  const inspector = (
    <InspectorShell title="Object" subtitle={object.id}>
      <Field label="Name">
        <CompactInput
          value={object.name}
          onChange={(e) => update(object.id, { name: e.target.value })}
        />
      </Field>
      <Field label="Description">
        <CompactTextarea
          rows={3}
          value={object.description ?? ''}
          onChange={(e) => update(object.id, { description: e.target.value || undefined })}
        />
      </Field>
      <Field label="Tags">
        <TagsField
          value={object.tags ?? []}
          suggestions={suggestions}
          onChange={(tags) => update(object.id, { tags: tags.length ? tags : undefined })}
        />
      </Field>
      <Field label="Tileset" helperText="Choosing another tileset clears the object's tiles.">
        <CompactSelect
          value={object.tilesetId}
          onChange={(e) => update(object.id, { tilesetId: e.target.value, tiles: [] })}
        >
          {!tileset && <option value={object.tilesetId}>{object.tilesetId}</option>}
          {[...tilesets.values()]
            .filter((entry) => !isSeasonTwin(entry))
            .map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
        </CompactSelect>
      </Field>
      <HStack justify="space-between">
        <Text fontSize="xs" color="editorMutedText">
          Size
        </Text>
        <Text fontSize="xs" fontFamily="mono">
          {size.width} × {size.height} tiles
        </Text>
      </HStack>
      <CaptionText>
        Collision comes from the tileset's tiles (red) and is edited in the tileset. On a map the
        object sorts by its bottom edge (the dashed line).
      </CaptionText>
      <Checkbox
        size="sm"
        isChecked={!!light}
        isDisabled={!object.tiles.length}
        onChange={(e) =>
          update(object.id, {
            light: e.target.checked
              ? {
                  x: (size.width * tileSize) / 2,
                  y: (size.height * tileSize) / 2,
                  color: DEFAULT_LIGHT_COLOR,
                  radius: DEFAULT_LIGHT_RADIUS,
                }
              : undefined,
          })
        }
      >
        Light
      </Checkbox>
      {light && (
        <>
          <Field label="Light colour">
            <HStack spacing={2}>
              <CompactInput
                aria-label="Light colour"
                type="color"
                value={light.color}
                w="12"
                p={0}
                onChange={(e) => setLight({ color: e.target.value })}
              />
              <Text fontSize="xs" fontFamily="mono" color="editorMutedText">
                {light.color}
              </Text>
            </HStack>
          </Field>
          <Field label="Light radius (tiles)">
            <CompactNumberInput
              aria-label="Light radius"
              min={0.5}
              max={16}
              step={0.5}
              value={light.radius}
              onChange={(_, value) => Number.isFinite(value) && value > 0 && setLight({ radius: value })}
            />
          </Field>
          <CaptionText>
            Click the flame on the preview. In the game the object stands upright, so the higher
            the point above its bottom edge, the higher the light. It shows as it gets dark.
          </CaptionText>
        </>
      )}
    </InspectorShell>
  );

  return (
    <ResizableEditorLayout
      viewportBackground={false}
      rightPanel={inspector}
      rightPanelDefaultSize={30}
      rightPanelMinSize={22}
      content={content}
    />
  );
}
