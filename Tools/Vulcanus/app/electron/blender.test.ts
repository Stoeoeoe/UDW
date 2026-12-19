// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { exportKitPieces } from './blender';

const blenderRoot = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Blender Foundation');
const blender = existsSync(blenderRoot)
  ? readdirSync(blenderRoot).map((folder) => path.join(blenderRoot, folder, 'blender.exe')).filter(existsSync).at(-1)
  : undefined;

// A pieces file: a bevelled wall in the `wall` collection, a reference cube in the scene collection, a pointed cap
// profile, and optionally a piece in two materials, a profile with a face, or saved while the wall is in Edit Mode with
// its height doubled there.
const makePieces = ({ twoMaterials = false, editing = false, filledProfile = false }) => `
import bmesh, bpy, sys
bpy.ops.wm.read_homefile(use_empty=True)
walls = bpy.data.collections.new('wall')
bpy.context.scene.collection.children.link(walls)
bpy.ops.mesh.primitive_cube_add(size=1, location=(5, 5, 0))
wall = bpy.context.object
wall.name = 'test_wall'
wall.scale = (2, 0.5, 3)
wall.data.materials.append(bpy.data.materials.new('test:plaster'))
if ${twoMaterials ? 'True' : 'False'}:
    wall.data.materials.append(bpy.data.materials.new('test:stone'))
wall.modifiers.new('Bevel', 'BEVEL').width = 0.05
bpy.context.scene.collection.objects.unlink(wall)
walls.objects.link(wall)
bpy.ops.mesh.primitive_cube_add(size=1)
bpy.context.object.name = 'Reference'
if ${editing ? 'True' : 'False'}:
    bpy.context.view_layer.objects.active = wall
    bpy.ops.object.mode_set(mode='EDIT')
    edited = bmesh.from_edit_mesh(wall.data)
    for vertex in edited.verts:
        vertex.co.z *= 2
    bmesh.update_edit_mesh(wall.data)
# A door: a step and a head, separate boxes in two materials.
doors = bpy.data.collections.new('door')
bpy.context.scene.collection.children.link(doors)
def box(x0, x1, y0, y1, z0, z1, offset):
    corners = [(x, y, z) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)]
    faces = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    return corners, [tuple(offset + i for i in face) for face in faces]
step, head = box(-0.5, 0.5, -0.25, 0, 0, 0.25, 0), box(-0.625, 0.625, -0.125, 0, 2, 2.125, 8)
door = bpy.data.meshes.new('test_door')
door.from_pydata(step[0] + head[0], [], step[1] + head[1])
door.materials.append(bpy.data.materials.new('test:stone'))
door.materials.append(bpy.data.materials.new('test:timber'))
for polygon in door.polygons:
    polygon.material_index = 0 if polygon.index < 6 else 1
doors.objects.link(bpy.data.objects.new('test_door', door))
# A cap profile drawn from its west end, away from the origin: the export starts at its east end, from the origin.
profiles = bpy.data.collections.new('profiles')
bpy.context.scene.collection.children.link(profiles)
cap = bpy.data.meshes.new('test_cap')
cap.from_pydata([(-1, 0, 0), (1, 0, 0), (0, 0, 0.5)], [(0, 2), (2, 1)], [(0, 1, 2)] if ${filledProfile ? 'True' : 'False'} else [])
cap_object = bpy.data.objects.new('test_cap', cap)
cap_object.location = (9, 9, 9)
profiles.objects.link(cap_object)
bpy.ops.wm.save_as_mainfile(filepath=sys.argv[-1])
`;

describe.skipIf(!blender)('exporting kit pieces from Blender', () => {
  let project: string;
  const manifestPath = 'kit/manifest.json';
  const setUp = async (options: { twoMaterials?: boolean; editing?: boolean; filledProfile?: boolean } = {}) => {
    project = await fs.mkdtemp(path.join(os.tmpdir(), 'vulcanus-pieces-'));
    await fs.mkdir(path.join(project, 'kit/blender~'), { recursive: true });
    const script = path.join(project, 'make.py');
    await fs.writeFile(script, makePieces(options));
    execFileSync(blender!, ['-b', '--factory-startup', '--python-exit-code', '1', '--python', script, '--',
      path.join(project, 'kit/blender~/pieces.blend')]);
    await fs.writeFile(path.join(project, manifestPath), JSON.stringify({
      version: 1, blend: 'blender~/pieces.blend',
      geometry: [{ id: 'test_door', stretch: { x: [-8, 8] } }, { id: 'removed_piece' }],
    }, null, 2));
  };
  const manifest = async () => JSON.parse(await fs.readFile(path.join(project, manifestPath), 'utf8'));
  beforeAll(() => {
    process.env.APP_ROOT = path.resolve(__dirname, '..');
  });
  afterEach(async () => {
    await fs.rm(project, { recursive: true, force: true });
  });

  it('writes a GLB per piece with modifiers applied and measures it into the manifest', { timeout: 60_000 }, async () => {
    await setUp();
    expect(await exportKitPieces(project, manifestPath)).toBe(2);
    const { version, blend, geometry } = await manifest();
    expect({ version, blend }).toEqual({ version: 1, blend: 'blender~/pieces.blend' });
    // Pieces keep their order and how they stretch; new pieces come last and removed ones go.
    expect(geometry.map(({ id }: { id: string }) => id)).toEqual(['test_door', 'test_wall']);
    const piece = geometry[1];
    expect(piece).toMatchObject({ id: 'test_wall', category: 'wall', file: 'geometry/test_wall.glb',
      material: 'test:plaster', sizeTiles: [2, 3, 0.5] });
    // Its origin is the object's, not the world's; Blender's Y runs away from the camera, glTF's Z towards it.
    expect(piece.bounds).toEqual([[-1, -1.5, -0.25], [1, 1.5, 0.25]]);
    // The bevel's faces are there: a plain box has 12 triangles.
    expect(piece.triangles).toBeGreaterThan(12);
    expect(existsSync(path.join(project, 'kit/geometry/test_wall.glb'))).toBe(true);
    // The bevelled wall is no box; the door's parts are, in glTF axes, each in its own material.
    expect(piece.boxes).toBeUndefined();
    expect(geometry[0]).toMatchObject({ category: 'door', material: 'test:stone', stretch: { x: [-8, 8] }, boxes: [
      { material: 'test:stone', min: [-0.5, 0, 0], max: [0.5, 0.25, 0.25] },
      { material: 'test:timber', min: [-0.625, 2, 0], max: [0.625, 2.125, 0.125] },
    ] });
    // Profiles are no pieces: their points run along the chain from the outer end, across and up from the origin.
    expect((await manifest()).profiles).toEqual([{ id: 'test_cap', points: [[1, 0], [0, 0.5], [-1, 0]] }]);
    expect(existsSync(path.join(project, 'kit/geometry/test_cap.glb'))).toBe(false);
  });

  it('exports a file saved while a piece was in Edit Mode, with the edits', { timeout: 60_000 }, async () => {
    await setUp({ editing: true });
    expect(await exportKitPieces(project, manifestPath)).toBe(2);
    expect((await manifest()).geometry[1].sizeTiles).toEqual([2, 6, 0.5]);
  });

  it('writes nothing while a piece is wrong', { timeout: 60_000 }, async () => {
    await setUp({ twoMaterials: true });
    const before = await manifest();
    await expect(exportKitPieces(project, manifestPath)).rejects.toThrow(
      'test_wall: a piece in several materials must be made of axis-aligned boxes, each in one material.');
    expect(await manifest()).toEqual(before);
    expect(existsSync(path.join(project, 'kit/geometry'))).toBe(false);
  });

  it('refuses a profile that is not a chain of edges', { timeout: 60_000 }, async () => {
    await setUp({ filledProfile: true });
    await expect(exportKitPieces(project, manifestPath)).rejects.toThrow(
      'test_cap: a profile is one open chain of edges, without faces, on the front (XZ) plane.');
  });
});

// A door one tile wide, 1.5 high and 2 px deep, in a material whose texture alternates red and blue texels, prepared
// for painting by the Vulcanus add-on. The texture is read back from disk into pixels.json.
const preparePainted = `
import bpy, json, os, sys
bpy.ops.wm.read_homefile(use_empty=True)
blend, addon = sys.argv[-2], sys.argv[-1]
image = bpy.data.images.new('stripes', 2, 1)
image.pixels = [1, 0, 0, 1, 0, 0, 1, 1]
material = bpy.data.materials.new('test:stripes')
material.node_tree.nodes.new('ShaderNodeTexImage').image = image
doors = bpy.data.collections.new('door')
bpy.context.scene.collection.children.link(doors)
corners = [(x, y, z) for x in (-0.5, 0.5) for y in (0, 0.125) for z in (0, 1.5)]
faces = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
mesh = bpy.data.meshes.new('test_door')
mesh.from_pydata(corners, [], faces)
mesh.materials.append(material)
door = bpy.data.objects.new('test_door', mesh)
doors.objects.link(door)
bpy.ops.wm.save_as_mainfile(filepath=blend)
sys.path.insert(0, addon)
import vulcanus_pieces
path = vulcanus_pieces.prepare_for_painting(door, blend)
bpy.ops.wm.save_mainfile()
saved = bpy.data.images.load(path)
with open(os.path.join(os.path.dirname(blend), 'pixels.json'), 'w') as file:
    json.dump({'size': list(saved.size), 'pixels': [round(value) for value in saved.pixels]}, file)
`;

describe.skipIf(!blender)('painting kit pieces', () => {
  it('bakes a piece into a texture on whole pixels and exports it in place of its material', { timeout: 60_000 },
    async () => {
      process.env.APP_ROOT = path.resolve(__dirname, '..');
      const project = await fs.mkdtemp(path.join(os.tmpdir(), 'vulcanus-painted-'));
      try {
        await fs.mkdir(path.join(project, 'kit/blender~'), { recursive: true });
        await fs.writeFile(path.join(project, 'kit/manifest.json'),
          JSON.stringify({ version: 1, pixelsPerTile: 16, blend: 'blender~/pieces.blend', geometry: [] }));
        const script = path.join(project, 'prepare.py');
        await fs.writeFile(script, preparePainted);
        execFileSync(blender!, ['-b', '--factory-startup', '--python-exit-code', '1', '--python', script, '--',
          path.join(project, 'kit/blender~/pieces.blend'), path.resolve(__dirname, '../resources/blender')]);
        const { size: [width], pixels } = JSON.parse(await fs.readFile(path.join(project, 'kit/blender~/pixels.json'), 'utf8'));
        // The front, 16 x 24 px, leads the texture: its texels alternate as the material lays them, opaque.
        const at = (x: number, y: number) => pixels.slice(4 * (y * width + x), 4 * (y * width + x) + 4);
        expect([at(0, 0), at(1, 0), at(15, 23), at(16, 0)]).toEqual([[1, 0, 0, 1], [0, 0, 1, 1], [0, 0, 1, 1], [0, 0, 0, 0]]);

        expect(await exportKitPieces(project, 'kit/manifest.json')).toBe(1);
        const { geometry } = JSON.parse(await fs.readFile(path.join(project, 'kit/manifest.json'), 'utf8'));
        expect(geometry[0]).toMatchObject({ id: 'test_door', texture: 'painted/test_door.png', sizeTiles: [1, 1.5, 0.125] });
        expect(geometry[0].material).toBeUndefined();
        expect(geometry[0].boxes).toBeUndefined();
      } finally {
        await fs.rm(project, { recursive: true, force: true });
      }
    });
});
