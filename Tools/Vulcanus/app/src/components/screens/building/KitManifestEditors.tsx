import { useState } from 'react';
import { Button, HStack, Text, VStack } from '@chakra-ui/react';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import { appearanceProblems } from '../../../lib/buildings/kitAppearance';
import { loadKitImage } from '../../../lib/buildings/kitAssets';
import { authoredRoofProfileSchema, detailSpriteSchema, type DetailSprite, type RoofProfile } from '../../../lib/buildings/kitManifestEntries';
import { fileSystem } from '../../../lib/fileSystem';
import { useEditorStore } from '../../../store/useEditorStore';
import { useResolvedKitsStore } from '../../../store/useResolvedKitsStore';
import { CompactInput, CompactSelect, Field, InspectorSection } from '../../common/Fields';
import { KitValuePicker } from './KitValuePicker';

type ManifestProps = { kit: ArchitectureKit; source: string };
type SpriteDraft = Pick<DetailSprite, 'id' | 'file' | 'category' | 'placement' | 'anchorPixels'>;
const newSprite: SpriteDraft = {
  id: '', file: '', category: '', placement: 'wall', anchorPixels: [0, 0],
};
const newProfile: RoofProfile = { id: '', points: [[0, 0], [1, 0]] };
const spriteCategoryDescriptions: Record<string, string> = {
  door: 'Door art',
  window: 'Window art',
  decal: 'Wall adornment',
  ornament: 'Wall adornment with contact shading',
  wear: 'Wall adornment coloured like the wall',
  clutter: 'Wall adornment or rooftop prop; billboards can become map objects',
  furniture: 'Billboards can become map objects',
};

function checkKitUses(source: string, before: ArchitectureKit, after: ArchitectureKit) {
  const state = useEditorStore.getState();
  for (const kit of [...state.buildingKits, ...Object.values(state.savedBuildingKits)]) {
    if (kit.source !== source || !kit.appearance) continue;
    const existing = new Set(appearanceProblems(kit.appearance, before));
    const problems = appearanceProblems(kit.appearance, after).filter((problem) => !existing.has(problem));
    if (problems.length) throw new Error(`${kit.name}: ${problems.join(' ')}`);
  }
}

function useManifestEdit(source: string) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const run = async (operation: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await operation();
      const { buildingKits, materials } = useEditorStore.getState();
      const { resolve } = useResolvedKitsStore.getState();
      await Promise.all(buildingKits.filter((kit) => kit.source === source).map((kit) => resolve(kit, materials)));
      setMessage('Saved to the shared manifest.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  };
  return { busy, run, feedback: (
    error ? <Text role="alert" color="editorDangerText">{error}</Text> :
      message && <Text role="status" fontSize="xs">{message}</Text>
  ) };
}

function Coordinates({ labels, value, change }: {
  labels: [string, string]; value: [number, number]; change: (value: [number, number]) => void;
}) {
  return <HStack>{labels.map((label, index) => (
    <Field key={label} label={label}>
      <CompactInput aria-label={label} type="number" step="any" value={Number.isNaN(value[index]) ? '' : value[index]}
        onChange={({ target }) => change(index === 0 ? [target.valueAsNumber, value[1]] : [value[0], target.valueAsNumber])} />
    </Field>
  ))}</HStack>;
}

export function DetailSpriteEditor({ kit, source }: ManifestProps) {
  const [selected, setSelected] = useState('');
  const root = source.slice(0, source.lastIndexOf('/') + 1);
  const sprite = kit.sprites.find(({ id }) => id === selected);
  return <InspectorSection title="Detail sprites">
    <Field label="Detail sprite">
      <CompactSelect aria-label="Detail sprite" value={sprite?.id ?? ''} onChange={({ target }) => setSelected(target.value)}>
        <option value="">New detail sprite</option>
        {kit.sprites.map(({ id, category, placement }) => (
          <option key={id} value={id}>{id} ({category}, {placement})</option>
        ))}
      </CompactSelect>
    </Field>
    <SpriteFields key={JSON.stringify(sprite)} kit={kit} source={source} sprite={sprite && { ...sprite, file: sprite.file.slice(root.length) }}
      onSelect={setSelected} />
  </InspectorSection>;
}

function SpriteFields({ kit, source, sprite, onSelect }: ManifestProps & {
  sprite?: DetailSprite; onSelect: (id: string) => void;
}) {
  const [draft, setDraft] = useState<SpriteDraft>(sprite ?? newSprite);
  const [imageError, setImageError] = useState('');
  const { busy, run, feedback } = useManifestEdit(source);
  const categories = [...new Set([...Object.keys(spriteCategoryDescriptions), ...kit.sprites.map(({ category }) => category)])]
    .sort().map((value) => ({ value, detail: spriteCategoryDescriptions[value] }));
  const chooseImage = async () => {
    setImageError('');
    try {
      const selected = await fileSystem.selectAsset();
      if (!selected) return;
      const project = useEditorStore.getState().projectPath;
      if (!project) throw new Error('Open a project before choosing sprite art.');
      const folder = source.slice(0, source.lastIndexOf('/') + 1);
      const root = project.replace(/\\/g, '/').replace(/\/$/, '') + '/' + folder;
      const file = selected.replace(/\\/g, '/');
      if (!file.toLowerCase().startsWith(root.toLowerCase()))
        throw new Error('Put the sprite image in a subfolder beside the manifest, such as details.');
      setDraft((current) => ({ ...current, file: file.slice(root.length) }));
    } catch (failure) {
      setImageError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  const save = () => run(async () => {
    const root = source.slice(0, source.lastIndexOf('/') + 1);
    const entry = detailSpriteSchema.parse({ ...draft, pixels: [1, 1], sizeTiles: [1, 1], filter: 'nearest' });
    const bitmap = await createImageBitmap(await loadKitImage(root + entry.file));
    try {
      entry.pixels = [bitmap.width, bitmap.height];
      entry.sizeTiles = [bitmap.width / kit.pixelsPerTile, bitmap.height / kit.pixelsPerTile];
    } finally {
      bitmap.close();
    }
    const remaining = kit.sprites.filter(({ id }) => id !== entry.id);
    checkKitUses(source, kit, { ...kit, sprites: [...remaining, entry] });
    await fileSystem.setKitManifestEntry(source, 'sprites', entry.id, entry, !sprite);
    onSelect(entry.id);
  });
  const remove = () => run(async () => {
    const id = sprite!.id;
    checkKitUses(source, kit, { ...kit, sprites: kit.sprites.filter((entry) => entry.id !== id) });
    await fileSystem.setKitManifestEntry(source, 'sprites', id, null, false);
    onSelect('');
  });
  return <VStack align="stretch">
    <Field label="Sprite ID"><CompactInput aria-label="Sprite ID" value={draft.id} isReadOnly={Boolean(sprite)}
      onChange={({ target }) => setDraft({ ...draft, id: target.value })} /></Field>
    <Field label="Image path relative to manifest">
      <HStack>
        <CompactInput aria-label="Image path relative to manifest" value={draft.file}
          placeholder="details/vent_arch.png" onChange={({ target }) => setDraft({ ...draft, file: target.value })} />
        <Button size="xs" isDisabled={busy} onClick={() => void chooseImage()}>Choose image</Button>
      </HStack>
      {imageError && <Text role="alert" color="editorDangerText">{imageError}</Text>}
    </Field>
    <HStack>
      <Field label="Sprite category">
        <KitValuePicker label="Sprite category" value={draft.category} choices={categories} custom
          onChange={(category) => setDraft({ ...draft, category })} />
      </Field>
      <Field label="Sprite placement"><CompactSelect aria-label="Sprite placement" value={draft.placement}
        onChange={({ target }) => setDraft({ ...draft, placement: target.value === 'wall' ? 'wall' : 'billboard' })}>
        <option value="wall">Wall</option><option value="billboard">Billboard</option>
      </CompactSelect></Field>
    </HStack>
    <Coordinates labels={['Anchor X (pixels)', 'Anchor Y (pixels)']} value={draft.anchorPixels}
      change={(anchorPixels) => setDraft({ ...draft, anchorPixels })} />
    <HStack>
      <Button size="xs" isLoading={busy} onClick={() => void save()}>Save sprite to manifest</Button>
      {sprite && <Button size="xs" isDisabled={busy} colorScheme="red" variant="ghost"
        onClick={() => void remove()}>Remove sprite</Button>}
    </HStack>
    {feedback}
  </VStack>;
}

export function RoofProfileEditor({ kit, source }: ManifestProps) {
  const [selected, setSelected] = useState('');
  const profile = kit.profiles.find(({ id }) => id === selected);
  return <InspectorSection title="Roof profiles">
    <Field label="Roof profile">
      <CompactSelect aria-label="Roof profile" value={profile?.id ?? ''} onChange={({ target }) => setSelected(target.value)}>
        <option value="">New roof profile</option>
        {kit.profiles.map(({ id }) => <option key={id} value={id}>{id}</option>)}
      </CompactSelect>
    </Field>
    <ProfileFields key={JSON.stringify(profile)} kit={kit} source={source} profile={profile} onSelect={setSelected} />
  </InspectorSection>;
}

function ProfileFields({ kit, source, profile, onSelect }: ManifestProps & {
  profile?: RoofProfile; onSelect: (id: string) => void;
}) {
  const [draft, setDraft] = useState(profile ?? newProfile);
  const { busy, run, feedback } = useManifestEdit(source);
  const authored = kit.profileOverrides?.find(({ id }) => id === profile?.id);
  const save = () => run(async () => {
    const entry = authoredRoofProfileSchema.parse(draft);
    if (!/^[a-z0-9_]+$/.test(entry.id) && !profile) throw new Error('Use lowercase letters, digits and underscores for the ID.');
    if (!profile && kit.profiles.some(({ id }) => id === entry.id)) throw new Error('That profile already exists.');
    await fileSystem.setKitManifestEntry(source, 'profileOverrides', entry.id, entry, !authored);
    onSelect(entry.id);
  });
  const remove = () => run(async () => {
    const id = authored!.id;
    if (!kit.exportedProfileIds?.includes(id))
      checkKitUses(source, kit, { ...kit, profiles: kit.profiles.filter((entry) => entry.id !== id) });
    await fileSystem.setKitManifestEntry(source, 'profileOverrides', id, null, false);
  });
  return <VStack align="stretch">
    <Text fontSize="xs">Points run across and up in tiles, starting at the outer end. Edits are kept when Blender exports again.</Text>
    <Field label="Profile ID"><CompactInput aria-label="Profile ID" value={draft.id} isReadOnly={Boolean(profile)}
      onChange={({ target }) => setDraft({ ...draft, id: target.value })} /></Field>
    {draft.points.map((point, index) => <HStack key={index} align="end">
      <Coordinates labels={[`Point ${index + 1} across`, `Point ${index + 1} up`]} value={point} change={(next) =>
        setDraft({ ...draft, points: draft.points.map((current, i) => i === index ? next : current) })} />
      <Button size="xs" isDisabled={draft.points.length <= 2} onClick={() =>
        setDraft({ ...draft, points: draft.points.filter((_, i) => i !== index) })}>Remove point</Button>
    </HStack>)}
    <HStack>
      <Button size="xs" onClick={() => setDraft({ ...draft, points: [...draft.points, [0, 0]] })}>Add point</Button>
      <Button size="xs" isLoading={busy} onClick={() => void save()}>Save profile to manifest</Button>
      {authored && <Button size="xs" isDisabled={busy} colorScheme="red" variant="ghost" onClick={() => void remove()}>
        {kit.exportedProfileIds?.includes(authored.id) ? 'Restore Blender profile' : 'Remove profile'}
      </Button>}
    </HStack>
    {feedback}
  </VStack>;
}
