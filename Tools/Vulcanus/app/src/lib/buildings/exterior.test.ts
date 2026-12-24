import { expect, it } from 'vitest';
import atlanteanManifest from '../../../../../../Assets/Vulcan/0204project/assets/kits/atlantean/manifest.json';
import atlantean from '../../../../../../Assets/Vulcan/0204project/Architecture/Atlantean/atlantean.kit.json';
import hall from '../../../../../../Assets/Vulcan/0204project/Architecture/Atlantean/atlantean_hall.building.json';
import manifest from '../../../../../../Assets/Vulcan/0204project/assets/kits/mediterranean/manifest.json';
import document from '../../../../../../Assets/Vulcan/0204project/Architecture/Mediterranean/mediterranean.kit.json';
import desertHouse from '../../../../../../Assets/Vulcan/0204project/Architecture/Middle Eastern/middle_eastern.building.json';
import desertDocument from '../../../../../../Assets/Vulcan/0204project/Architecture/Middle Eastern/middle-eastern.kit.json';
import type { Building } from '../../types/building';
import { parseArchitectureKit, windowArt } from './architectureKit';
import { assembleExterior, assembleModuleExterior, exteriorOpeningFrames, exteriorProblems, lowestWindowBase, wallRole } from './exterior';
import { farmhouse } from './farmhouse.fixture';
import { appearanceProblems, appearanceSchema, availableKitPieces } from './kitAppearance';
import { placedOpening, wallEdgeAt } from './massingEdit';
import { libraryMaterials } from './materialLibrary.fixture';

const appearance = appearanceSchema.parse(document.appearance);
const kit = { ...parseArchitectureKit(document.source, manifest, libraryMaterials), appearance: { ...appearance,
  pieces: { ...appearance.pieces, acroterion: 'acroterion', windowSurround: '' }, pieceTags: { ...appearance.pieceTags, acroterion: 'luxurious' } } };

it('assembles the belfry with its window and the open portico with only its placed kit pieces', () => {
  const belfry = appearance.modules.find(({ id }) => id === 'belfry')!;
  const tower = assembleModuleExterior(belfry, kit);
  const window = windowArt(kit, belfry.windows[0].size)!;
  expect(tower).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'exterior-wall' }),
    expect.objectContaining({ id: 'exterior-roof' }),
    expect.objectContaining({ id: window.id, sprite: true }),
  ]));
  expect(tower.some(({ id, sprite }) => sprite && id === kit.appearance.pieces.door)).toBe(false);

  const portico = appearance.modules.find(({ id }) => id === 'portico')!;
  const porticoPieces = assembleModuleExterior(portico, kit);
  expect(porticoPieces).toHaveLength(portico.pieces.length);
  expect(porticoPieces).toContainEqual(expect.objectContaining({ id: 'pediment', position: [2, 3, -1] }));
});

it('builds outlined sandstone corners on the flat house and earth roofs when its block is pitched', () => {
  const desertKit = { ...parseArchitectureKit(desertDocument.source, manifest, libraryMaterials),
    appearance: appearanceSchema.parse(desertDocument.appearance) };
  const flat = desertHouse as Building;
  const flatPieces = assembleExterior(flat, desertKit);
  expect(flatPieces.find(({ id }) => id === 'exterior-wall-posts'))
    .toMatchObject({ material: 'base:sandstone_dressed', surface: { texels: true } });
  expect(flatPieces.find(({ id }) => id === 'exterior-parapet-coping'))
    .toMatchObject({ material: 'base:sandstone_dressed', surface: { texels: true } });
  const massing = flat.massing!;
  for (const [roof, trim] of [
    [{ kind: 'gable', ridge: 'y', rise: 1 }, 'exterior-rake-boards'],
    [{ kind: 'hip', rise: 1 }, 'exterior-ridge-caps'],
    [{ kind: 'shed', side: 'north', rise: 1 }, 'exterior-eave-trim'],
    [{ kind: 'shed', side: 'east', rise: 1 }, 'exterior-eave-trim'],
  ] as const) {
    const pitched: Building = { ...flat, massing: { ...massing, blocks: massing.blocks.map((block) => ({ ...block, roof })) } };
    expect(exteriorProblems(pitched, desertKit)).toEqual([]);
    const pieces = assembleExterior(pitched, desertKit);
    expect(pieces.find(({ id }) => id === 'exterior-roof')).toMatchObject({ material: 'base:roof_earth' });
    expect(pieces.find(({ id }) => id === trim)).toMatchObject({ surface: { texels: true } });
    if (roof.kind === 'hip') {
      const cap = pieces.find(({ id }) => id === trim)!.surface!;
      const [block] = pitched.massing!.blocks;
      const capXs = cap.vertices.filter((_, index) => index % 3 === 0);
      // The diagonal caps reach the eaves on both sides of the house, beyond the level ridge.
      expect(Math.min(...capXs)).toBeLessThan(block.x + 0.5);
      expect(Math.max(...capXs)).toBeGreaterThan(block.x + block.width - 0.5);
    }
  }
});

/** The farmhouse with its gable facing the game camera, so its ridge ends above the front wall. */
const frontGable = (tags?: string[]): Building => {
  const house = farmhouse();
  return { ...house, tags, massing: { ...house.massing!,
    blocks: house.massing!.blocks.map((block) => ({ ...block, roof: { kind: 'gable', ridge: 'y', rise: 1.25 } })) } };
};

it('inks both outer side boards and ends the Atlantean Hall ridge at the bare rear eave', () => {
  const appearance = appearanceSchema.parse(atlantean.appearance);
  const assets = parseArchitectureKit(atlantean.source, atlanteanManifest, libraryMaterials);
  const pieces = assembleExterior(hall as Building, { ...assets, appearance });
  const side = pieces.find(({ id }) => id === 'exterior-eave-boards')!;
  const width = assets.materials.find(({ id }) => id === side.material)!.pixels[0];
  const u = side.surface!.tiles.filter((_, i) => i % 2 === 0);
  expect(Math.min(...u)).toBeCloseTo(0);
  expect(Math.max(...u)).toBeCloseTo(width);
  const rear = (id: string) => Math.min(...pieces.find((piece) => piece.id === id)!.surface!.vertices
    .filter((_, i) => i % 3 === 2));
  expect(rear('exterior-ridge-caps')).toBeCloseTo(rear('exterior-roof'));
});

it('keeps the hall’s joined roof, authored openings, and placed features identifiable in the preview', () => {
  const assets = parseArchitectureKit(atlantean.source, atlanteanManifest, libraryMaterials);
  const pieces = assembleExterior(hall as Building, { ...assets, appearance: appearanceSchema.parse(atlantean.appearance) });
  const roof = pieces.find(({ id }) => id === 'exterior-roof')!.surface!;
  expect(new Set(roof.pickRanges!.map(({ id }) => id))).toEqual(new Set(['block:main', 'block:block-2']));
  expect(roof.pickRanges!.every(({ from, to }) => from % 3 === 0 && to % 3 === 0)).toBe(true);
  expect(pieces).toEqual(expect.arrayContaining([
    expect.objectContaining({ pickId: 'window:ground-middle' }),
    expect.objectContaining({ pickId: `entrance:${hall.massing.entrance.id}` }),
    expect.objectContaining({ id: 'crystal_spires', pickId: 'feature:grove' }),
  ]));
});

it('stands the apex ornament only on buildings with the tag the kit asks for', () => {
  const ornaments = (building: Building) => assembleExterior(building, kit).filter(({ id }) => id === 'acroterion');
  expect(ornaments(frontGable())).toEqual([]);
  expect(ornaments(frontGable(['fish']))).toEqual([]);
  const [ornament] = ornaments(frontGable(['luxurious']));
  expect(ornament).toMatchObject({ sprite: true, exteriorOnly: true });
  // Centred on the 6-tile-wide block's ridge, above the eave.
  expect(ornament.position[0]).toBe(3);
  expect(ornament.position[1]).toBeGreaterThan(1.25);
  const untagged = { ...kit, appearance: { ...kit.appearance, pieceTags: { ...kit.appearance.pieceTags, acroterion: '' } } };
  expect(assembleExterior(frontGable(), untagged).filter(({ id }) => id === 'acroterion')).toHaveLength(1);
});

it('crosses the apex ornament where thatch rolled over the verges meets, in front of the rolls', () => {
  const ornament = (material: string) => {
    const gable = frontGable(['luxurious']);
    const house: Building = { ...gable, roof: { material },
      massing: { ...gable.massing!, blocks: gable.massing!.blocks.map((block) => ({ ...block, height: 2.5 })) } };
    const pieces = assembleExterior(house, kit);
    return { pieces, ornament: pieces.find(({ id }) => id === 'acroterion')! };
  };
  const { pieces, ornament: thatched } = ornament('base:roof_thatch');
  expect(thatched.position[1]).toBeCloseTo(2.5 + 1.25);
  const rolls = pieces.find(({ id }) => id === 'exterior-rake-boards')!.surface!.vertices.filter((_, i) => i % 3 === 2);
  expect(thatched.position[2]).toBeGreaterThan(Math.max(...rolls));
  // On a slate roof it stands on top of the ridge cap instead.
  expect(ornament('base:roof_slate_coarse').ornament.position[1]).toBeGreaterThan(2.5 + 1.25);
});

it('runs the frieze under a pitched front eave only on tagged buildings, and shades the wall head on the rest', () => {
  const friezeKit = { ...kit, appearance: { ...kit.appearance,
    pieces: { ...kit.appearance.pieces, frieze: 'base:frieze_meander_band' },
    members: { ...kit.appearance.members, frieze: { ...kit.appearance.members.frieze, thickness: 6 } },
    pieceTags: { ...kit.appearance.pieceTags, frieze: 'luxurious' } } };
  const pieces = (building: Building) => assembleExterior(building, friezeKit);
  // The highest shadow as wide as the front wall between its corner posts.
  const shadowTop = (building: Building) => Math.max(...pieces(building)
    .filter(({ id, contactShadow }) => id === 'contact_shadow' && contactShadow![0] > 4)
    .map(({ position, contactShadow }) => position[1] + contactShadow![1] / 2));
  const plain = frontGable();
  expect(pieces(plain).some(({ id }) => id === 'exterior-eave-frieze')).toBe(false);
  const luxurious = frontGable(['luxurious']);
  const [frieze] = pieces(luxurious).filter(({ id }) => id === 'exterior-eave-frieze');
  const heights = frieze.surface!.vertices.filter((_, i) => i % 3 === 1);
  const pixel = 1 / kit.pixelsPerTile;
  // The frieze hangs six pixels from the wall head, where the plain wall's shadow starts; its own shadow starts below it.
  expect(Math.max(...heights) - Math.min(...heights)).toBeCloseTo(6 * pixel);
  expect(Math.max(...heights)).toBeCloseTo(shadowTop(plain));
  expect(shadowTop(luxurious)).toBeCloseTo(shadowTop(plain) - 6 * pixel);
});

it('sets a corner stone at the foot of each outside front corner, rising above the plinth', () => {
  const [stones] = assembleExterior(frontGable(), kit).filter(({ id }) => id === 'exterior-corner-stones');
  const v = stones.surface!.vertices;
  const xs = v.filter((_, i) => i % 3 === 0);
  const heights = v.filter((_, i) => i % 3 === 1);
  const pixel = 1 / kit.pixelsPerTile;
  // One stone at each end of the 6-tile front, standing on the ground and three pixels above the plinth.
  expect(xs.filter((x) => x > 1 && x < 5)).toEqual([]);
  expect(xs.some((x) => x < 0.5) && xs.some((x) => x > 5.5)).toBe(true);
  expect(Math.min(...heights)).toBe(0);
  expect(Math.max(...heights)).toBeCloseTo(kit.appearance.members.plinth.thickness * pixel + 3 * pixel);
  // None stands where a tile's south face meets the next row of the house: no wall shows there, so it would poke through.
  const depths = v.filter((_, i) => i % 3 === 2);
  expect(Math.max(...depths) - Math.min(...depths)).toBeLessThan(0.5);
});

it('lays out a wall detail rule only on buildings with the tag it asks for', () => {
  const rule = { id: 'banner', name: 'Banner', sprites: ['hanging_banner'], walls: ['front' as const], mode: 'entrance' as const,
    minHeight: 10, maxHeight: 14, chance: 1, count: 1, onlyTagged: 'luxurious' };
  const banners = (building: Building) => assembleExterior(building, { ...kit, appearance: { ...kit.appearance,
    adornments: { ...kit.appearance.adornments, rules: [rule] } } }).filter(({ id }) => id === 'hanging_banner');
  expect(banners(frontGable())).toEqual([]);
  expect(banners(frontGable(['luxurious']))).toHaveLength(1);
});

it('places a window on a tower wall that rises above the lower roof in front of it, clear of that roof', () => {
  const house = farmhouse();
  const tower = { id: 'tower', x: 1, y: 0, width: 2, depth: 2, storeys: 3, roof: { kind: 'hip', rise: 1 } } as const;
  const building: Building = { ...house, massing: { ...house.massing!, blocks: [...house.massing!.blocks, tower] } };
  // The tower's front wall stands on the line between its tiles and the hall's in front.
  const face = wallEdgeAt(building.massing!, { x: 1.5, y: 2.1 });
  expect(face).toEqual({ x: 1, y: 1, side: 'south' });
  const placed = placedOpening(building, 'window', face!, kit)!;
  const window = placed.massing!.windows!.at(-1)!;
  expect(window.bottom).toBe(lowestWindowBase(building.massing!, kit, face!));
  expect(window.bottom).toBeGreaterThan(1);
  const withWindow = (bottom: number): Building => ({ ...building, massing: { ...placed.massing!,
    windows: placed.massing!.windows!.map((entry) => entry.id === window.id ? { ...entry, bottom } : entry) } });
  expect(exteriorProblems(withWindow(window.bottom), kit)).toEqual([]);
  expect(exteriorProblems(withWindow(1), kit)).toContain(`Exterior window ${window.id} sits below the roof in front of it.`);
  // Doors still lead out onto open ground only.
  expect(placedOpening(building, 'door', face!, kit)).toBeUndefined();
});

it('centres a half-step window on the line between two tiles and keeps its neighbours clear of it', () => {
  const house = farmhouse();
  const [window] = house.massing!.windows!;
  const halfStep: Building = { ...house, massing: { ...house.massing!, windows: [{ ...window, halfStep: true }] } };
  expect(exteriorProblems(halfStep, kit)).toEqual([]);
  const art = kit.appearance.pieces.window;
  const sprites = assembleExterior(halfStep, kit).filter(({ id, sprite }) => id === art && sprite);
  // The window on tile 1's front wall now stands on the line to tile 2.
  expect(sprites.map(({ position }) => position[0])).toEqual([2, 2]);
  const crowded: Building = { ...halfStep, massing: { ...halfStep.massing!,
    windows: [...halfStep.massing!.windows!, { ...window, id: 'window-2', x: 2 }] } };
  expect(exteriorProblems(crowded, kit)).toContain('Exterior openings overlap at (2, 3).');
  // On the house's last tile there is no next tile to share the line with.
  const off: Building = { ...halfStep, massing: { ...halfStep.massing!, windows: [{ ...window, x: 5, halfStep: true }] } };
  expect(exteriorProblems(off, kit)).toContain(
    `Exterior window ${window.id} must face an open tile or a wall rising above a lower block.`);
});

it('swaps in the glazed window only on buildings with its tag', () => {
  const glazedKit = { ...kit, appearance: { ...kit.appearance,
    pieces: { ...kit.appearance.pieces, window: 'window_grille', glazedWindow: 'window_grille_glazed' },
    pieceTags: { ...kit.appearance.pieceTags, glazedWindow: 'luxurious' } } };
  const windows = (tags?: string[]) => assembleExterior({ ...farmhouse(), tags }, glazedKit)
    .filter(({ sprite, id }) => sprite && id.startsWith('window_grille')).map(({ id }) => id);
  expect(new Set(windows())).toEqual(new Set(['window_grille']));
  expect(new Set(windows(['luxurious']))).toEqual(new Set(['window_grille_glazed']));
});

it('keeps a door surround standing proud of the wall under the eave', () => {
  const fits = (height: number, doorSurround: string) => !exteriorProblems({ ...farmhouse(), massing: {
    ...farmhouse().massing!, windows: [],
    blocks: farmhouse().massing!.blocks.map((block) => ({ ...block, height, roof: { kind: 'hip' as const, rise: 2 } })),
  } }, { ...kit, appearance: { ...kit.appearance, pieces: { ...kit.appearance.pieces, doorSurround } } })
    .includes('Exterior opening entrance does not fit under the roof.');
  // Some wall is tall enough for the door alone but not for its surround under the falling overhang.
  const heights = Array.from({ length: 48 }, (_, i) => 1.5 + i / 16);
  expect(heights.some((height) => fits(height, '') && !fits(height, 'door_surround_stone'))).toBe(true);
});

it('rolls a thatched roof over its eave instead of a flat board', () => {
  const edge = (material: string) => assembleExterior({ ...farmhouse(), roof: { material } }, kit)
    .find(({ id }) => id === 'exterior-eave-trim')!.surface!.vertices.filter((_, i) => i % 3 === 2);
  const { overhang } = kit.appearance.roof;
  // The slate's board ends at the eave; the thatch's roll swells out beyond it.
  expect(Math.max(...edge('base:roof_slate_coarse'))).toBeCloseTo(overhang);
  expect(Math.max(...edge('base:roof_thatch'))).toBeGreaterThan(overhang + 1 / 16);
});

it('swaps in the ornate door only on buildings with its tag', () => {
  const ornateKit = { ...kit, appearance: { ...kit.appearance,
    pieces: { ...kit.appearance.pieces, door: 'door_plank', ornateDoor: 'door_panelled' },
    pieceTags: { ...kit.appearance.pieceTags, ornateDoor: 'luxurious' } } };
  const doors = (tags?: string[]) => assembleExterior({ ...farmhouse(), tags }, ornateKit)
    .filter(({ sprite, id }) => sprite && id.startsWith('door_')).map(({ id }) => id);
  expect(new Set(doors())).toEqual(new Set(['door_plank']));
  expect(new Set(doors(['luxurious']))).toEqual(new Set(['door_panelled']));
});

it("builds the kit's window surround round each window in place of its sill and lintel", () => {
  const pixel = 1 / kit.pixelsPerTile;
  const framedKit = { ...kit, appearance: { ...kit.appearance,
    pieces: { ...kit.appearance.pieces, windowSurround: 'window_surround_stone' } } };
  const window = assembleExterior(farmhouse(), kit).find(({ id, sprite, shoulders, turn }) => sprite && !shoulders &&
    !turn && kit.sprites.some((art) => art.id === id && id.startsWith('window')))!;
  const art = kit.sprites.find(({ id }) => id === window.id)!;
  const [centre, artBottom] = window.position;
  const bottom = artBottom + pixel;
  const head = bottom + (art.pixels[1] - 1) * pixel;
  const width = Math.min(1 - 2 * pixel, (art.pixels[0] - 2) * pixel);
  /** The dressed stone's corners round the window: beside it up its height, and its lowest and highest. */
  const stoneRound = (shell: ReturnType<typeof assembleExterior>) => {
    const vertices = shell.filter(({ id, material }) => id === 'exterior-opening-stone' && material === 'base:stone_dressed')
      .flatMap(({ surface }) => surface!.vertices);
    const corners = vertices.flatMap((_, i) => (i % 3 ? [] : [[vertices[i], vertices[i + 1]]]))
      .filter(([x]) => Math.abs(x - centre) < width / 2 + 3 * pixel);
    return {
      jamb: corners.some(([x, y]) => Math.abs(x - (centre - width / 2 - 2 * pixel)) < 1e-6 && y > bottom + pixel && y < head - pixel),
      low: Math.min(...corners.map(([, y]) => y)), high: Math.max(...corners.map(([, y]) => y)),
    };
  };
  expect(stoneRound(assembleExterior(farmhouse(), kit)).jamb).toBe(false);
  // The jambs stretch up the art; the sill hangs two pixels under its foot and the head stands two over its top.
  const framed = stoneRound(assembleExterior(farmhouse(), framedKit));
  expect(framed.jamb).toBe(true);
  expect(framed.low).toBeCloseTo(bottom - 2 * pixel);
  expect(framed.high).toBeCloseTo(head + 2 * pixel);
  expect(appearanceProblems(framedKit.appearance, framedKit)).toEqual([]);
});

it('stands a painted door in the doorway in place of the door sprite', () => {
  // A painted door one tile wide and 23 px tall, measured like a 16 x 24 px sprite.
  const door = { ...kit.geometry[0], id: 'test_painted_door', category: 'door', material: undefined,
    texture: 'assets/kits/mediterranean/painted/test_painted_door.png', sizeTiles: [1, 23 / 16, 2 / 16] as [number, number, number] };
  // A door piece not yet prepared for painting is not offered.
  const unprepared = { ...door, id: 'test_unprepared_door', material: kit.geometry[0].material, texture: undefined };
  const paintedKit = { ...kit, geometry: [...kit.geometry, door, unprepared],
    appearance: { ...kit.appearance, pieces: { ...kit.appearance.pieces, door: door.id } } };
  const offered = availableKitPieces(paintedKit, 'door').map(({ id }) => id);
  expect(offered).toContain(door.id);
  expect(offered).not.toContain(unprepared.id);
  const pieces = assembleExterior(farmhouse(), paintedKit);
  const placed = pieces.filter(({ id }) => id === door.id);
  expect(placed.length).toBeGreaterThan(0);
  expect(placed.every(({ painted, sprite }) => painted && !sprite)).toBe(true);
  // It stands on the step's threshold, where the sprite's art row above its transparent one would.
  const sprite = assembleExterior(farmhouse(), { ...kit, appearance: { ...kit.appearance,
    pieces: { ...kit.appearance.pieces, door: 'door_oak' } } }).filter(({ id, shoulders }) => id === 'door_oak' && !shoulders);
  expect(placed.map(({ position }) => position[1])).toEqual(sprite.map(({ position }) => position[1] + 1 / 16));
  expect(exteriorProblems(farmhouse(), paintedKit)).toEqual(exteriorProblems(farmhouse(), kit));
});

it("sweeps the kit's drawn ridge cap profile along its ridges, or lays the ridge piece without one", () => {
  const { pieces } = kit.appearance;
  const withCap = (points?: [number, number][]) => assembleExterior(farmhouse(), { ...kit,
    profiles: kit.profiles.map((profile) => (profile.id === pieces.ridgeProfile && points ? { ...profile, points } : profile)) });
  const top = (shell: ReturnType<typeof assembleExterior>) => {
    const vertices = shell.find(({ id }) => id === 'exterior-ridge-caps')!.surface!.vertices;
    return Math.max(...vertices.filter((_, i) => i % 3 === 1));
  };
  const drawn = kit.profiles.find(({ id }) => id === pieces.ridgeProfile)!.points;
  // The same width drawn twice as tall stands the cap higher above the ridge; scaled to the ridge, size is relative.
  const round = top(withCap());
  const tall = top(withCap(drawn.map(([out, up]) => [out, up * 2])));
  expect(tall).toBeGreaterThan(round);
  expect(top(withCap(drawn.map(([out, up]) => [out * 3, up * 3])))).toBeCloseTo(round);
  const plain = assembleExterior(farmhouse(), { ...kit, appearance: { ...kit.appearance,
    pieces: { ...pieces, ridgeProfile: '' } } });
  expect(plain.some(({ id }) => id === 'exterior-ridge-caps')).toBe(false);
  expect(plain.some(({ id }) => id === pieces.ridge)).toBe(true);
});

it('flashes a taller wall where a lower hip roof meets it without degenerate pieces', () => {
  // Cuts along the main block's west wall meet at 0.5 and 0.5 plus rounding here.
  const house = farmhouse();
  const building: Building = { ...house, massing: {
    blocks: [
      { id: 'main', x: 3, y: 0, width: 8, depth: 5, storeys: 1, height: 2.5, roof: { kind: 'hip', rise: 2.5 } },
      { id: 'store', x: 0, y: 2, width: 3, depth: 3, storeys: 1, height: 1.5, roof: { kind: 'hip', rise: 1.25 } },
    ],
    entrance: { id: 'entrance', x: 7, y: 4, side: 'south' },
  } };
  const pieces = assembleExterior(building, kit);
  expect(pieces.find(({ id }) => id === 'exterior-flashing')!.surface!.vertices.length).toBeGreaterThan(0);
  expect(pieces.flatMap(({ surface }) => surface?.vertices ?? []).every(Number.isFinite)).toBe(true);
});

it("lays the kit's railing along the court edges of a flat roof in place of the solid parapet", () => {
  const kitAsAuthored = { ...parseArchitectureKit(desertDocument.source, manifest, libraryMaterials),
    appearance: appearanceSchema.parse(desertDocument.appearance) };
  const desertKit = { ...kitAsAuthored, appearance: { ...kitAsAuthored.appearance,
    pieces: { ...kitAsAuthored.appearance.pieces, railing: '' } } };
  const railedKit = { ...desertKit, appearance: { ...desertKit.appearance,
    pieces: { ...desertKit.appearance.pieces, railing: 'railing_timber' } } };
  const flat = desertHouse as Building;
  const court: Building = { ...flat, massing: { ...flat.massing!, holes: [{ id: 'court', x: 3, y: 2, width: 2, depth: 2 }] } };
  const railPieces = (building: Building, theKit: typeof desertKit) => assembleExterior(building, theKit)
    .filter(({ id, roof, material }) => id === 'exterior-piece' && roof && material === 'base:timber');
  expect(railPieces(court, desertKit)).toEqual([]);
  const railed = railPieces(court, railedKit);
  // Every module of the run has its baluster, so a two tile court edge carries many parts.
  expect(railed.length).toBeGreaterThan(20);
  expect(railPieces(flat, railedKit)).toEqual([]);
  expect(appearanceProblems(railedKit.appearance, railedKit)).toEqual([]);
  expect(exteriorProblems(court, railedKit)).toEqual([]);
});

it("repeats the kit's merlon piece along the front parapet in place of the plain merlons", () => {
  const kitAsAuthored = { ...parseArchitectureKit(desertDocument.source, manifest, libraryMaterials),
    appearance: appearanceSchema.parse(desertDocument.appearance) };
  const plainKit = { ...kitAsAuthored, appearance: { ...kitAsAuthored.appearance,
    pieces: { ...kitAsAuthored.appearance.pieces, merlon: '' } } };
  const merlons = (theKit: typeof plainKit) => assembleExterior(desertHouse as Building, theKit)
    .filter(({ id, roof }) => id === 'exterior-piece' && roof);
  expect(merlons(plainKit)).toEqual([]);
  // Each merlon is a block and a cap, so the piece's parts come in pairs along the front.
  expect(kitAsAuthored.appearance.pieces.merlon).toBe('merlon_stepped');
  const placed = merlons(kitAsAuthored);
  expect(placed.length).toBeGreaterThan(4);
  expect(appearanceProblems(kitAsAuthored.appearance, kitAsAuthored)).toEqual([]);
  expect(exteriorProblems(desertHouse as Building, kitAsAuthored)).toEqual([]);
});

it("adds windows from the kit's bay rules without touching pinned windows or doors", () => {
  const house = farmhouse();
  const rule = { id: 'ground', walls: ['front' as const, 'side' as const, 'back' as const], storeys: [0],
    bays: ['edge' as const, 'middle' as const, 'entrance' as const], size: 'medium' as const };
  const ruled = { ...kit, appearance: { ...kit.appearance, bays: { width: 2, windows: [rule] } } };
  const windows = (theKit: typeof kit) => exteriorOpeningFrames(house.massing!, theKit).filter(({ kind }) => kind === 'window');
  const pinned = windows(kit);
  expect(pinned).toHaveLength(house.massing!.windows!.length);
  const added = windows(ruled);
  expect(added.length).toBeGreaterThan(pinned.length);
  // Pinned windows stay, and none of the new ones stands on a pinned window or a door.
  for (const window of pinned) expect(added).toContainEqual(window);
  const doors = exteriorOpeningFrames(house.massing!, ruled).filter(({ kind }) => kind !== 'window');
  const centre = ({ x, y, side, halfStep }: { x: number; y: number; side: string; halfStep?: boolean }) =>
    (side === 'north' || side === 'south' ? x : y) + (halfStep ? 1 : 0.5);
  for (const window of added.filter(({ id }) => id.startsWith('facade-')))
    for (const other of [...pinned, ...doors])
      if (other.side === window.side && (window.side === 'north' || window.side === 'south' ? other.y === window.y : other.x === window.x))
        expect(Math.abs(centre(other) - centre(window))).toBeGreaterThanOrEqual(1);
  expect(exteriorProblems(house, ruled)).toEqual([]);
});

it("names each wall's role by where the entrance is, whichever side that is", () => {
  const sides = ['south', 'west', 'north', 'east'] as const;
  expect(sides.map((side) => wallRole(side, 'south', false))).toEqual(['front', 'side', 'back', 'side']);
  expect(sides.map((side) => wallRole(side, 'east', false))).toEqual(['side', 'back', 'side', 'front']);
  expect(wallRole('south', 'south', true)).toBe('courtyard');
});
