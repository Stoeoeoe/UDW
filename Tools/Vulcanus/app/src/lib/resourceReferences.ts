import type { EditorResourceTypeId } from '../types/editorResource';
import type {
  Character,
  DialogueDocument,
  EntityType,
  Map as GameMap,
  PropertyDefinition,
  PropertyValues,
  Shop,
  Tileset,
} from '../types/schema';
import type { Cutscene } from '../types/cutscene';
import type { ObjectDefinition } from '../types/object';
import type { BiomeDefinition } from './biomes';
import { isEditorResourceTypeId } from './editorResourceTypes';
import type { IslandElementDefinition, IslandSpecification } from './islandPlanningModel';
import type { Plant } from './plants';
import type { Surface } from './terrainPalette';
import type { Quest } from '../types/quest';
import type { Routine } from '../types/routine';
import type { Building, BuildingKit } from '../types/building';

/** One resource pointing at another, such as a quest objective naming a character. */
export interface ResourceReference {
  from: ResourceKey;
  to: ResourceKey;
  /** What the pointer is, for example "Objective: Talk to Fabia". */
  via: string;
}

export interface ResourceKey {
  type: EditorResourceTypeId;
  id: string;
}

/** The resources whose references are known. Add a type here and an extractor below to include it. */
export interface ReferenceSources {
  characters: readonly Character[];
  quests: readonly Quest[];
  routines: readonly Routine[];
  dialogues: readonly DialogueDocument[];
  shops: readonly Shop[];
  buildings: readonly Building[];
  maps?: readonly GameMap[];
  tilesets?: readonly Tileset[];
  entityTypes?: readonly EntityType[];
  cutscenes?: readonly Cutscene[];
  objects?: readonly ObjectDefinition[];
  buildingKits?: readonly BuildingKit[];
  plants?: readonly Plant[];
  biomes?: readonly BiomeDefinition[];
  islandElements?: readonly IslandElementDefinition[];
  islandSpecifications?: readonly IslandSpecification[];
  terrainSurfaces?: readonly Pick<Surface, 'id' | 'mapTerrainIds'>[];
}

type Link = Pick<ResourceReference, 'to' | 'via'>;
const link = (type: EditorResourceTypeId, id: string | null | undefined, via: string): Link[] =>
  id ? [{ to: { type, id }, via }] : [];

const fromCharacter = (character: Character): Link[] =>
  (character.dialogues ?? []).flatMap((entry, index) =>
    link('dialogue', entry.dialogue, `Dialogue ${index + 1}`),
  );

const fromQuest = (quest: Quest): Link[] => [
  ...link('character', quest.giver, 'Giver'),
  ...quest.steps.flatMap((step) =>
    step.objectives.flatMap((objective): Link[] => {
      const via = `Objective: ${objective.text}`;
      switch (objective.kind) {
        case 'talk':
          return [
            ...link('character', objective.character, via),
            ...link('dialogue', objective.dialogue, via),
          ];
        case 'deliver':
          return [
            ...link('character', objective.character, via),
            ...link('item', objective.item, via),
            ...link('dialogue', objective.dialogue, via),
          ];
        case 'have':
          return link('item', objective.item, via);
        case 'reach':
          return link('location', objective.map, via);
        default:
          return [];
      }
    }),
  ),
];

const fromRoutine = (routine: Routine): Link[] => {
  const goals = [...(routine.overrides ?? []), ...routine.variants].flatMap((entry) =>
    [entry, ...(entry.pickOne ?? [])].flatMap((day) => day.goals ?? []),
  );
  return [
    ...link('character', routine.character, 'Character'),
    ...link('location', routine.home.map, 'Home'),
    ...link('dialogue', routine.dialogue, 'Start of the day'),
    ...goals.flatMap((goal) => [
      ...link('dialogue', goal.walkingDialogue, `Goal ${goal.id} (walking)`),
      ...link('dialogue', goal.dialogue, `Goal ${goal.id}`),
      ...(goal.destination === 'home'
        ? []
        : link('location', goal.destination.map, `Goal ${goal.id}`)),
    ]),
  ];
};

const fromDialogue = (dialogue: DialogueDocument): Link[] =>
  dialogue.nodes.flatMap((node): Link[] => {
    if (node.type === 'line') return link('character', node.speaker, 'Speaker');
    if (node.type === 'jump') return link('dialogue', node.targetDialogueId, 'Jump');
    return [];
  });

const fromShop = (shop: Shop): Link[] =>
  shop.offerings.flatMap((offering) => link('item', offering.itemId, 'Sells'));

const fromBuilding = (building: Building): Link[] => [
  ...link('building-kit', building.kit, 'Kit'),
  ...link('location', building.interiorMapId, 'Interior'),
];

/** The resources named by an entity's reference properties, such as the shop of a counter. */
const fromProperties = (
  definitions: readonly PropertyDefinition[],
  values: PropertyValues,
  via: string,
): Link[] =>
  definitions.flatMap((definition) => {
    const type = definition.constraints?.referenceType;
    const id = values[definition.key];
    return definition.type === 'reference' && type && isEditorResourceTypeId(type) && typeof id === 'string'
      ? link(type, id, `${via}: ${definition.label}`)
      : [];
  });

const fromEntityType = (type: EntityType): Link[] =>
  fromProperties(
    type.properties,
    Object.fromEntries(type.properties.map(({ key, defaultValue }) => [key, defaultValue])),
    'Default',
  );

const fromMap = (map: GameMap, entityTypes: ReadonlyMap<string, EntityType>): Link[] => {
  const entities = new Set([...map.entities, ...map.layers.flatMap((layer) => layer.entities ?? [])]);
  return [
    ...link('tileset', map.baseTilesetId, 'Base tileset'),
    ...(map.tilesetRefs ?? []).flatMap((id) => link('tileset', id, 'Tileset')),
    ...link('music', map.metadata?.musicCue, 'Music'),
    ...(map.locationLinks ?? []).flatMap((entry) =>
      link('location', entry.targetMapId, `Exit ${entry.label || entry.id}`),
    ),
    ...(map.spatialPrimitives?.triggers ?? []).flatMap((trigger) =>
      link('cutscene', trigger.cutsceneId, `Trigger ${trigger.label || trigger.id}`),
    ),
    ...map.layers.flatMap((layer) => [
      ...(layer.objectInstances ?? []).flatMap((entry) => link('object', entry.objectId, 'Placed')),
      ...(layer.buildings ?? []).flatMap((entry) => link('building', entry.buildingId, 'Placed')),
      ...(layer.stamps ?? []).flatMap((entry) => link('tileset', entry.tilesetId, 'Stamp')),
      ...(layer.groundWeights?.materials ?? []).flatMap((entry) =>
        link('terrain', entry.terrainId, 'Ground'),
      ),
    ]),
    ...[...entities].flatMap((entity) => [
      ...link('entity', entity.typeId, 'Placed'),
      ...fromProperties(
        entityTypes.get(entity.typeId)?.properties ?? [],
        entity.properties ?? {},
        entity.label || entity.id,
      ),
    ]),
  ];
};

const fromTileset = (tileset: Tileset): Link[] =>
  link('tileset', tileset.baseTilesetId, 'Redraws for a season');

const fromObject = (object: ObjectDefinition): Link[] => link('tileset', object.tilesetId, 'Tileset');

/** Every named text inside plain data, with the key it stands under; a list's entries stand under the list's key. */
function texts(value: unknown, key = ''): { key: string; text: string }[] {
  if (typeof value === 'string') return [{ key, text: value }];
  if (Array.isArray(value)) return value.flatMap((entry) => texts(entry, key));
  if (value && typeof value === 'object')
    return Object.entries(value).flatMap(([name, entry]) => texts(entry, name));
  return [];
}

/** The names Unity's cutscene actions give the arguments that hold a resource. */
const CUTSCENE_ARGUMENTS: Partial<Record<string, EditorResourceTypeId>> = {
  character: 'character',
  definition: 'character',
  dialogue: 'dialogue',
  itemId: 'item',
  cue: 'music',
};

const fromCutscene = ({ mapId, onStart, sequence, onComplete, graphs }: Cutscene): Link[] => [
  ...link('location', mapId, 'Map'),
  // An argument may name an actor declared in the scene; only namespaced IDs are resources.
  ...texts({ onStart, sequence, onComplete, graphs }).flatMap(({ key, text }) => {
    const type = CUTSCENE_ARGUMENTS[key];
    return type && text.includes(':') ? link(type, text, 'Step') : [];
  }),
];

/** "roofMaterial" as "Roof material". */
const fieldWords = (key: string) => {
  const words = key.replace(/([A-Z])/g, (letter) => ` ${letter.toLowerCase()}`);
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Local names in a kit's appearance are its own pieces; the namespaced ones are library materials. */
const fromKit = (kit: BuildingKit): Link[] =>
  texts(kit.appearance).flatMap(({ key, text }) =>
    /^[a-z0-9][a-z0-9_-]*:[a-z0-9]/.test(text) ? link('material', text, fieldWords(key)) : [],
  );

const fromPlant = (plant: Plant): Link[] =>
  plant.nodes.flatMap((node) =>
    'element' in node ? link('plant-element', node.element, `Node ${node.id}`) : [],
  );

const fromBiome = (biome: Omit<BiomeDefinition, 'id' | 'name'>): Link[] => [
  ...Object.entries(biome.surfacePalette ?? {}).flatMap(([surface, id]) =>
    link('terrain', id, `Surface ${surface}`),
  ),
  ...link('terrain', biome.cliffRockType, 'Cliffs'),
  ...link('music', biome.musicCue, 'Music'),
];

const ISLAND_FIELDS: Partial<Record<string, EditorResourceTypeId>> = {
  definition: 'island-element',
  building: 'building',
  object: 'object',
};

/** Island data nests its placements deeply, so its resources are found by the names of their fields. */
const fromIslandData = (data: unknown): Link[] =>
  texts(data).flatMap(({ key, text }) => {
    const type = ISLAND_FIELDS[key];
    return type && text.includes(':') ? link(type, text, fieldWords(key)) : [];
  });

const fromIslandElement = (element: IslandElementDefinition): Link[] => {
  const asset = 'asset' in element.placement ? element.placement.asset : undefined;
  return [...(asset ? link(asset.kind, asset.id, 'Resource') : []), ...fromIslandData(element)];
};

const fromIslandSpecification = ({ intent }: IslandSpecification): Link[] => [
  ...link('biome', intent.biome, 'Biome'),
  ...fromBiome(intent),
  ...fromIslandData(intent),
];

type ReferenceBuckets = Map<string, ResourceReference[]>;

function append(buckets: ReferenceBuckets, resource: ResourceKey, reference: ResourceReference) {
  const key = `${resource.type}:${resource.id}`;
  const bucket = buckets.get(key);
  if (bucket) bucket.push(reference);
  else buckets.set(key, [reference]);
}

/** Index each distinct reference by both endpoints for the Links menu. */
export function allReferences(sources: ReferenceSources) {
  const incoming: ReferenceBuckets = new Map();
  const outgoing: ReferenceBuckets = new Map();
  const seen = new Set<string>();
  // Maps, roads and biomes name a surface by its map terrain ID, such as "grass".
  const surfaceIds = new Map(
    (sources.terrainSurfaces ?? []).flatMap(({ id, mapTerrainIds }) =>
      mapTerrainIds.map((alias) => [alias, id] as const),
    ),
  );
  const collect = <T extends { id: string }>(
    type: EditorResourceTypeId,
    resources: readonly T[],
    extract: (resource: T) => Link[],
  ) => {
    for (const resource of resources)
      for (const { to: target, via } of extract(resource)) {
        const surface = target.type === 'terrain' ? surfaceIds.get(target.id) : undefined;
        const to = surface ? { ...target, id: surface } : target;
        const key = JSON.stringify([type, resource.id, to.type, to.id, via]);
        if (seen.has(key) || (to.type === type && to.id === resource.id)) continue;
        seen.add(key);
        const reference = { from: { type, id: resource.id }, to, via };
        append(outgoing, reference.from, reference);
        append(incoming, to, reference);
      }
  };
  collect('character', sources.characters, fromCharacter);
  collect('quest', sources.quests, fromQuest);
  collect('routine', sources.routines, fromRoutine);
  collect('dialogue', sources.dialogues, fromDialogue);
  collect('shop', sources.shops, fromShop);
  collect('building', sources.buildings, fromBuilding);
  const entityTypes = new Map((sources.entityTypes ?? []).map((type) => [type.id, type]));
  collect('location', sources.maps ?? [], (map) => fromMap(map, entityTypes));
  collect('entity', sources.entityTypes ?? [], fromEntityType);
  collect('tileset', sources.tilesets ?? [], fromTileset);
  collect('cutscene', sources.cutscenes ?? [], fromCutscene);
  collect('object', sources.objects ?? [], fromObject);
  collect('building-kit', sources.buildingKits ?? [], fromKit);
  collect('plant', sources.plants ?? [], fromPlant);
  collect('biome', sources.biomes ?? [], (biome) => fromBiome(biome));
  collect('island-element', sources.islandElements ?? [], fromIslandElement);
  collect('island-specification', sources.islandSpecifications ?? [], fromIslandSpecification);
  return { incoming, outgoing };
}

type ReferenceIndex = ReturnType<typeof allReferences>;

/** What the resource points at. */
export const usesOf = (references: ReferenceIndex, resource: ResourceKey) =>
  references.outgoing.get(`${resource.type}:${resource.id}`) ?? [];

/** What points at the resource. */
export const usedBy = (references: ReferenceIndex, resource: ResourceKey) =>
  references.incoming.get(`${resource.type}:${resource.id}`) ?? [];
