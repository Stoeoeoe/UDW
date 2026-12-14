import { useEffect, useRef } from 'react';
import { Box, HStack, Text, VStack } from '@chakra-ui/react';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import type { KitAppearance } from '../../../lib/buildings/kitAppearance';
import { loadKitImage } from '../../../lib/buildings/kitAssets';
import { BUILDING_PLAN_LABEL_HEX, BUILDING_PLAN_WALL_HEX } from '../../../lib/editorColors';
import { CompactInput, Field } from '../../common/Fields';

type Members = KitAppearance['members'];
type Member = keyof Members;

const memberLabels: Record<Member, string> = {
  plinth: 'Plinth', wallBeam: 'Wall beam', cornerPost: 'Corner post', sill: 'Window sill', lintel: 'Window lintel',
  frieze: 'Frieze', coping: 'Parapet coping', merlon: 'Merlons', rake: 'Rake board', eave: 'Eave board',
  frontRidge: 'Front ridge cap', sideRidge: 'Side ridge cap',
};
const MEMBERS = Object.keys(memberLabels) as Member[];
/** Members of pitched roofs alone, and of flat roofs alone. */
const pitched = new Set<Member>(['rake', 'eave', 'frontRidge', 'sideRidge']);
const flat = new Set<Member>(['merlon']);
const fieldLabels = {
  thickness: 'thickness', projection: 'projection', overhang: 'overhang', depth: 'depth', width: 'width', gap: 'gap',
} as const;

/** The members that apply to the kit's roof kinds. */
const membersOf = ({ roof }: KitAppearance) => MEMBERS.filter((member) =>
  !(pitched.has(member) && roof.kinds.every((kind) => kind === 'flat')) && !(flat.has(member) && !roof.kinds.includes('flat')));

const pieceMaterial = (kit: ArchitectureKit, id: string) => kit.geometry.find((piece) => piece.id === id)?.material;

/** The material each member is laid in, from the kit's finish assets. */
function memberMaterial(kit: ArchitectureKit, { pieces }: KitAppearance, member: Member) {
  switch (member) {
    case 'plinth': return pieces.foundation;
    case 'wallBeam': return pieces.frame;
    case 'cornerPost': return pieces.cornerPost || pieces.frame;
    case 'sill': case 'coping': return pieces.trim || pieces.foundation;
    case 'lintel': return pieces.lintel;
    case 'frieze': return pieces.frieze;
    case 'merlon': return pieces.wall || pieceMaterial(kit, 'exterior_wall');
    case 'rake': return pieceMaterial(kit, pieces.rake);
    case 'eave': return pieceMaterial(kit, pieces.eave);
    case 'frontRidge': case 'sideRidge': return pieces.ridgeMaterial || pieces.roofMaterial;
  }
}

/**
 * What the cross-section drawing shows of a member, in art pixels: its size out of the wall face and up it. A ridge cap
 * keeps its piece's proportions and a merlon shows its front.
 */
function sectionOf(kit: ArchitectureKit, appearance: KitAppearance, member: Member): [number, number] {
  const { members, roof, pieces } = appearance;
  switch (member) {
    case 'merlon': return [members.merlon.width, members.merlon.thickness];
    case 'rake': return [members.rake.depth, members.rake.thickness];
    case 'eave': return [roof.overhang * kit.pixelsPerTile, members.eave.thickness];
    case 'frontRidge': case 'sideRidge': {
      const { width } = members[member];
      const cap = kit.geometry.find(({ id }) => id === pieces.ridge);
      return [width, cap ? width * cap.sizeTiles[1] / cap.sizeTiles[0] : width / 2];
    }
    default: return [members[member].projection, members[member].thickness];
  }
}

const SCALE = 4;
/** Each member's column in the cross-sections, in art pixels: wide enough for its section. */
const columnsOf = (kit: ArchitectureKit, appearance: KitAppearance) =>
  membersOf(appearance).map((member) => Math.max(4, Math.ceil(sectionOf(kit, appearance, member)[0])));
const GAP = 8;
const TILE = 16;

/**
 * Every member's cross-section at pixel scale, side by side: the wall face on the left, the member's thickness up it and
 * its projection out of it, filled with its material, beside a one-tile bar for scale.
 */
function CrossSections({ kit, appearance }: { kit: ArchitectureKit; appearance: KitAppearance }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const width = (2 + columnsOf(kit, appearance).reduce((sum, column) => sum + column + GAP, 0)) * SCALE;
  const height = (TILE + 2) * SCALE;
  useEffect(() => {
    let current = true;
    const draw = async () => {
      const context = ref.current?.getContext('2d');
      if (!context) return;
      const shown = membersOf(appearance);
      const patterns = await Promise.all(shown.map(async (member) => {
        const asset = kit.materials.find(({ id }) => id === memberMaterial(kit, appearance, member));
        return asset ? createImageBitmap(await loadKitImage(asset.file)) : undefined;
      }));
      if (!current) {
        patterns.forEach((bitmap) => bitmap?.close());
        return;
      }
      const columns = columnsOf(kit, appearance);
      context.clearRect(0, 0, width, height);
      context.imageSmoothingEnabled = false;
      context.fillStyle = BUILDING_PLAN_LABEL_HEX;
      context.fillRect(0, SCALE, SCALE, TILE * SCALE);
      let x = 2 + GAP;
      shown.forEach((member, index) => {
        const [out, up] = sectionOf(kit, appearance, member);
        context.fillStyle = BUILDING_PLAN_WALL_HEX;
        context.fillRect(x * SCALE - SCALE, SCALE, SCALE, TILE * SCALE);
        const bitmap = patterns[index];
        const pattern = bitmap && context.createPattern(bitmap, 'repeat');
        pattern?.setTransform(new DOMMatrix().scale(SCALE));
        context.fillStyle = pattern ?? BUILDING_PLAN_LABEL_HEX;
        context.fillRect(x * SCALE, (TILE + 1 - up) * SCALE, out * SCALE, up * SCALE);
        bitmap?.close();
        x += columns[index] + GAP;
      });
    };
    void draw();
    return () => {
      current = false;
    };
  }, [kit, appearance, width, height]);
  return (
    <VStack align="start" spacing={1}>
      <canvas ref={ref} aria-label="Member cross-sections" width={width} height={height} />
      <Text fontSize="xs" color="editorMutedText">
        At {SCALE}× pixel scale, in the order below: each member's thickness up the wall face and its projection out
        of it; a rake board's depth, an eave board's reach over the roof's overhang, a ridge cap's width, and a
        merlon's front. The bar on the left is one tile.
      </Text>
    </VStack>
  );
}

/** The kit's members: each one's rectangular cross-section in art pixels, drawn to compare at a glance. */
export function KitMemberControls({ kit, appearance, onChange }: {
  kit: ArchitectureKit;
  appearance: KitAppearance;
  onChange: (members: Members, label: string) => boolean;
}) {
  return (
    <VStack align="stretch" spacing={3}>
      <CrossSections kit={kit} appearance={appearance} />
      {membersOf(appearance).map((member) => (
        <Box key={member}>
          <Text fontSize="xs" fontWeight="semibold">{memberLabels[member]}</Text>
          <HStack align="start" spacing={2}>
            {Object.entries(appearance.members[member]).map(([field, value]) => {
              const label = `${memberLabels[member]} ${fieldLabels[field as keyof typeof fieldLabels]} (pixels)`;
              return (
                <Field label={fieldLabels[field as keyof typeof fieldLabels]} key={field}>
                  <CompactInput
                    key={value}
                    aria-label={label}
                    type="number"
                    step={1}
                    defaultValue={value}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur();
                    }}
                    onBlur={(event) => {
                      const number = event.currentTarget.valueAsNumber;
                      if (number !== value && !onChange({ ...appearance.members,
                        [member]: { ...appearance.members[member], [field]: number } }, label))
                        event.currentTarget.value = String(value);
                    }}
                  />
                </Field>
              );
            })}
          </HStack>
        </Box>
      ))}
    </VStack>
  );
}
