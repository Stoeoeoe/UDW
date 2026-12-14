"""Export a kit's pieces from its .blend file, one GLB per piece, and measure them.

Run by Vulcanus: blender -b pieces.blend --python export_pieces.py -- <request.json>
Every mesh object in a top-level collection is a piece: the object's name is the piece ID, the collection's name its
category and its one material the library material it is laid in. Objects directly in the scene collection are
ignored, so reference models can sit beside the pieces. Modifiers are applied and the object's rotation and scale
baked in; its origin is the piece's origin. The measurements are written to the request's report file.

A piece made only of axis-aligned boxes, one per separate part, also reports its boxes, each in its own material, so
it may use several: Vulcanus lays each box as bordered trim and stretches the piece by moving the boxes' faces.

A piece prepared for painting (by the Vulcanus add-on) is laid in its one painted material instead, and reports the
texture that material shows, relative to the kit folder, in place of a library material.
"""
import json
import os
import re
import sys

import bpy

PIECE_ID = re.compile(r'^[a-z0-9_]+$')
PAINTED_PREFIX = 'painted:'


def painted_texture(material, root):
    """The kit-relative path of the texture a painted material shows, or None when it shows none inside the kit."""
    node = next((node for node in material.node_tree.nodes if node.type == 'TEX_IMAGE' and node.image), None)
    if node is None:
        return None
    path = os.path.relpath(bpy.path.abspath(node.image.filepath), root).replace(os.sep, '/')
    return None if path.startswith('../') else path


def pieces():
    for collection in bpy.context.scene.collection.children:
        for obj in collection.all_objects:
            if obj.type == 'MESH':
                yield collection.name, obj


def baked_mesh(obj):
    """The object's mesh with modifiers applied and its rotation and scale, but not its position, baked in."""
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = bpy.data.meshes.new_from_object(evaluated)
    matrix = obj.matrix_world.copy()
    matrix.translation = (0, 0, 0)
    mesh.transform(matrix)
    if matrix.determinant() < 0:
        mesh.flip_normals()
    return mesh


def boxes_of(mesh, materials):
    """The mesh's parts as boxes in glTF axes, each in one material, or None when a part is not an axis-aligned box."""
    parent = list(range(len(mesh.vertices)))

    def root(index):
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    for polygon in mesh.polygons:
        for vertex in polygon.vertices[1:]:
            parent[root(vertex)] = root(polygon.vertices[0])
    parts = {}
    for polygon in mesh.polygons:
        parts.setdefault(root(polygon.vertices[0]), []).append(polygon)
    # glTF axes: Blender's Z is up (glTF Y) and its Y points away from the camera (glTF -Z).
    point = lambda index: tuple(round(value, 6) for value in (mesh.vertices[index].co.x, mesh.vertices[index].co.z,
                                                               -mesh.vertices[index].co.y))
    boxes = []
    for polygons in parts.values():
        corners = {point(vertex) for polygon in polygons for vertex in polygon.vertices}
        axes = [sorted({corner[k] for corner in corners}) for k in range(3)]
        flat = all(any(len({point(vertex)[k] for vertex in polygon.vertices}) == 1 for k in range(3))
                   for polygon in polygons)
        used = {materials[polygon.material_index] for polygon in polygons}
        if len(corners) != 8 or any(len(values) != 2 for values in axes) or not flat or len(used) != 1:
            return None
        boxes.append({'material': used.pop(), 'min': [values[0] for values in axes],
                      'max': [values[1] for values in axes]})
    return sorted(boxes, key=lambda box: (box['min'][1], box['min'][0], box['min'][2]))


def export(piece_id, mesh, path):
    obj = bpy.data.objects.new(piece_id, mesh)
    bpy.context.scene.collection.objects.link(obj)
    for other in bpy.context.view_layer.objects:
        other.select_set(False)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_materials='NONE',
                              export_yup=True, export_texcoords=True, export_normals=True, export_extras=False)
    bpy.data.objects.remove(obj)


def main():
    with open(sys.argv[sys.argv.index('--') + 1], encoding='utf-8') as file:
        request = json.load(file)
    # A file saved while a piece was being edited opens in Edit Mode; leaving it writes the edits into the mesh.
    if bpy.context.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    found, problems, measured = list(pieces()), [], {}
    for _, obj in found:
        if not PIECE_ID.match(obj.name):
            problems.append(f'{obj.name}: a piece is named by its ID, in lower case letters, digits and underscores.')
        materials = [slot.material.name if slot.material else None for slot in obj.material_slots]
        painted = [slot.material for slot in obj.material_slots if slot.material and
                   slot.material.name.startswith(PAINTED_PREFIX)]
        texture = painted_texture(painted[0], request['root']) if painted else None
        mesh = baked_mesh(obj)
        boxes = boxes_of(mesh, materials) if all(materials) and materials and not painted else None
        measured[obj.name] = mesh, materials, boxes, texture
        if not materials or not all(materials):
            problems.append(f'{obj.name}: every material slot of a piece needs a material from the library.')
        elif painted and len(materials) > 1:
            problems.append(f'{obj.name}: a painted piece is laid in its one painted material only.')
        elif painted and texture is None:
            problems.append(f'{obj.name}: its painted material must show a texture inside the kit folder.')
        elif len(set(materials)) > 1 and boxes is None:
            problems.append(f'{obj.name}: a piece in several materials must be made of axis-aligned boxes, '
                            'each in one material.')
    if not found:
        problems.append('The file has no pieces: put each piece in a collection named by its category.')
    report = []
    # Nothing is written while a piece is wrong, so the manifest and the GLBs never disagree.
    for category, obj in [] if problems else found:
        mesh, materials, boxes, texture = measured[obj.name]
        points = [(v.co.x, v.co.z, -v.co.y) for v in mesh.vertices]
        low = [min(p[k] for p in points) for k in range(3)]
        high = [max(p[k] for p in points) for k in range(3)]
        file = f"{request['geometryFolder']}/{obj.name}.glb"
        export(obj.name, mesh, f"{request['root']}/{file}")
        report.append({
            'id': obj.name, 'category': category, 'file': file,
            **({'texture': texture} if texture else {'material': materials[0]}),
            'bounds': [[round(x, 6) for x in low], [round(x, 6) for x in high]],
            'sizeTiles': [round(b - a, 6) for a, b in zip(low, high)],
            'triangles': sum(len(polygon.vertices) - 2 for polygon in mesh.polygons),
            **({'boxes': boxes} if boxes else {}),
        })
    for mesh, *_ in measured.values():
        bpy.data.meshes.remove(mesh)
    with open(request['report'], 'w', encoding='utf-8') as file:
        json.dump({'pieces': report, 'problems': problems}, file)


main()
