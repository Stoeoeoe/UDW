"""Vulcanus's tools for a kit's pieces file, installed into Blender with the material library.

Object > Vulcanus > Prepare for painting gives the active piece its own pixel texture to paint by hand: it unwraps the
piece on whole pixels at the kit's pixels per tile, each face as it is seen from outside, and bakes into the texture the
texels its library materials show there. The texture is written to `painted/<piece id>.png` beside the kit's manifest
and the piece is laid in one material showing it. Blender reloads a painted texture when it is saved elsewhere.
"""
import json
import math
import os
from collections import deque

import bpy

bl_info = {
    'name': 'Vulcanus pieces',
    'author': 'Vulcanus',
    'version': (1, 0, 0),
    'blender': (4, 2, 0),
    'location': 'View3D > Object > Vulcanus',
    'description': 'Prepares kit pieces for painting by hand.',
    'category': 'Object',
}

PAINTED_FOLDER = 'painted'
PAINTED_PREFIX = 'painted:'


class PaintingError(Exception):
    pass


def kit_of(blend_path):
    """The kit folder holding the pieces file's manifest, and its pixels per tile."""
    if not blend_path:
        raise PaintingError('Save the pieces file in its kit first.')
    root = os.path.dirname(os.path.dirname(blend_path))
    manifest = os.path.join(root, 'manifest.json')
    if not os.path.exists(manifest):
        raise PaintingError(f'No kit manifest at {manifest}.')
    with open(manifest, encoding='utf-8') as file:
        return root, json.load(file)['pixelsPerTile']


def facing(normal):
    """The axis a face looks along most, and which way."""
    axis = max(range(3), key=lambda k: abs(normal[k]))
    return axis, 1 if normal[axis] > 0 else -1


def project(point, axis, sign):
    """A point on a face as the face is seen from outside, right and up; the top is seen with north up."""
    x, y, z = point
    if axis == 0:
        return sign * y, z
    if axis == 1:
        return -sign * x, z
    return x, sign * y


def unproject(u, v, axis, sign, normal, origin):
    """The point on a face's plane that `project` puts at (u, v)."""
    def solve(known):
        k = axis
        rest = sum(normal[i] * (known[i] - origin[i]) for i in range(3) if i != k)
        known[k] = origin[k] - rest / normal[k]
        return known
    if axis == 0:
        return solve([0.0, sign * u, v])
    if axis == 1:
        return solve([-sign * u, 0.0, v])
    return solve([u, sign * v, 0.0])


def inside(px, py, polygon):
    crossings = False
    for (ax, ay), (bx, by) in zip(polygon, polygon[1:] + polygon[:1]):
        if (ay > py) != (by > py) and px < ax + (py - ay) * (bx - ax) / (by - ay):
            crossings = not crossings
    return crossings


class Texels:
    """A library material's texels as Blender lays them: its image repeated in object space at the kit's density."""

    def __init__(self, material, pixels_per_tile):
        node = next((node for node in material.node_tree.nodes if node.type == 'TEX_IMAGE' and node.image), None) \
            if material and material.node_tree else None
        if node is None:
            raise PaintingError(f'Material {material.name if material else "(empty)"} shows no texture to bake.')
        self.width, self.height = node.image.size
        self.pixels = node.image.pixels[:]
        self.pixels_per_tile = pixels_per_tile

    def at(self, point, axis):
        # Blender's box projection reads the image across the two other axes, unsigned.
        u, v = [point[k] for k in range(3) if k != axis]
        column = math.floor(u * self.pixels_per_tile + 1e-6) % self.width
        row = math.floor(v * self.pixels_per_tile + 1e-6) % self.height
        start = 4 * (row * self.width + column)
        return self.pixels[start:start + 4]


def islands_of(mesh):
    """Faces joined by an edge and looking the same way, each group laid on the texture as one piece."""
    facings = [facing(polygon.normal) for polygon in mesh.polygons]
    by_edge = {}
    for polygon in mesh.polygons:
        for key in polygon.edge_keys:
            by_edge.setdefault(key, []).append(polygon.index)
    seen, islands = set(), []
    for polygon in mesh.polygons:
        if polygon.index in seen:
            continue
        island, queue = [], deque([polygon.index])
        seen.add(polygon.index)
        while queue:
            index = queue.popleft()
            island.append(index)
            for key in mesh.polygons[index].edge_keys:
                for other in by_edge[key]:
                    if other not in seen and facings[other] == facings[index]:
                        seen.add(other)
                        queue.append(other)
        islands.append((facings[polygon.index], island))
    return islands


def prepare_for_painting(obj, blend_path):
    """Unwraps and bakes `obj` into `painted/<id>.png` and lays it in one material showing it. Returns the path."""
    if obj is None or obj.type != 'MESH':
        raise PaintingError('Select the piece to paint.')
    if obj.modifiers:
        raise PaintingError(f'{obj.name}: apply its modifiers first.')
    if any(abs(value) > 1e-6 for value in obj.rotation_euler) or any(abs(value - 1) > 1e-6 for value in obj.scale):
        raise PaintingError(f'{obj.name}: apply its rotation and scale first (Ctrl+A).')
    if not obj.material_slots or any(slot.material is None for slot in obj.material_slots):
        raise PaintingError(f'{obj.name}: give every face a library material to bake from.')
    root, pixels_per_tile = kit_of(blend_path)
    path = os.path.join(root, PAINTED_FOLDER, f'{obj.name}.png')
    if os.path.exists(path):
        raise PaintingError(f'{obj.name} is already painted in {PAINTED_FOLDER}/{obj.name}.png. '
                            'Delete that file to start again.')
    mesh = obj.data
    texels = [Texels(slot.material, pixels_per_tile) for slot in obj.material_slots]

    # Each island's faces in its own pixels, then the islands packed in rows, a pixel apart.
    laid = []
    for (axis, sign), faces in islands_of(mesh):
        points = {index: [project(mesh.vertices[vertex].co * pixels_per_tile, axis, sign)
                          for vertex in mesh.polygons[index].vertices] for index in faces}
        us = [u for polygon in points.values() for u, _ in polygon]
        vs = [v for polygon in points.values() for _, v in polygon]
        low = (math.floor(min(us) + 1e-6), math.floor(min(vs) + 1e-6))
        size = (math.ceil(max(us) - 1e-6) - low[0], math.ceil(max(vs) - 1e-6) - low[1])
        laid.append({'axis': axis, 'sign': sign, 'faces': faces, 'points': points, 'low': low, 'size': size})
    # Largest first, and of the same size the face towards the camera, so the front leads the texture.
    laid.sort(key=lambda island: (-island['size'][1], -island['size'][0], (island['axis'], island['sign']) != (1, -1)))
    row_width = max(max(island['size'][0] for island in laid),
                    math.ceil(math.sqrt(sum((w + 1) * (h + 1) for w, h in (i['size'] for i in laid)))))
    x = y = row_height = width = 0
    for island in laid:
        w, h = island['size']
        if x and x + w > row_width:
            x, y, row_height = 0, y + row_height + 1, 0
        island['at'] = (x, y)
        x += w + 1
        row_height = max(row_height, h)
        width = max(width, x - 1)
    height = y + row_height

    pixels = [0.0] * (4 * width * height)
    covered = [False] * (width * height)
    for island in laid:
        axis, sign, (left, bottom), (ox, oy) = island['axis'], island['sign'], island['low'], island['at']
        w, h = island['size']
        for index in island['faces']:
            polygon = mesh.polygons[index]
            corners = [(u - left, v - bottom) for u, v in island['points'][index]]
            origin = mesh.vertices[polygon.vertices[0]].co
            for j in range(max(0, math.floor(min(v for _, v in corners))), min(h, math.ceil(max(v for _, v in corners)))):
                for i in range(max(0, math.floor(min(u for u, _ in corners))), min(w, math.ceil(max(u for u, _ in corners)))):
                    if not inside(i + 0.5, j + 0.5, corners):
                        continue
                    point = unproject((left + i + 0.5) / pixels_per_tile, (bottom + j + 0.5) / pixels_per_tile,
                                      axis, sign, polygon.normal, origin)
                    at = (oy + j) * width + ox + i
                    pixels[4 * at:4 * at + 4] = texels[polygon.material_index].at(point, axis)
                    covered[at] = True
        # Pixels a slanted edge only grazes take the colour of the nearest baked pixel of the island.
        queue = deque((i, j) for j in range(h) for i in range(w) if covered[(oy + j) * width + ox + i])
        while queue:
            i, j = queue.popleft()
            source = (oy + j) * width + ox + i
            for ni, nj in ((i + 1, j), (i - 1, j), (i, j + 1), (i, j - 1)):
                at = (oy + nj) * width + ox + ni
                if 0 <= ni < w and 0 <= nj < h and not covered[at]:
                    pixels[4 * at:4 * at + 4] = pixels[4 * source:4 * source + 4]
                    covered[at] = True
                    queue.append((ni, nj))

    while mesh.uv_layers:
        mesh.uv_layers.remove(mesh.uv_layers[0])
    uv = mesh.uv_layers.new(name='UVMap')
    for island in laid:
        (left, bottom), (ox, oy) = island['low'], island['at']
        for index in island['faces']:
            for loop, (u, v) in zip(mesh.polygons[index].loop_indices, island['points'][index]):
                uv.data[loop].uv = ((u - left + ox) / width, (v - bottom + oy) / height)

    os.makedirs(os.path.dirname(path), exist_ok=True)
    name = PAINTED_PREFIX + obj.name
    image = bpy.data.images.new(name, width, height, alpha=True)
    image.pixels = pixels
    image.filepath_raw = path
    image.file_format = 'PNG'
    image.save()
    image.filepath = bpy.path.relpath(path, start=os.path.dirname(blend_path))
    mesh.materials.clear()
    mesh.materials.append(painted_material(name, image))
    for polygon in mesh.polygons:
        polygon.material_index = 0
    return path


def painted_material(name, image):
    material = bpy.data.materials.new(name)
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    nodes.clear()
    output = nodes.new('ShaderNodeOutputMaterial')
    shader = nodes.new('ShaderNodeBsdfPrincipled')
    shader.inputs['Roughness'].default_value = 1.0
    shader.inputs['Specular IOR Level'].default_value = 0.0
    texture = nodes.new('ShaderNodeTexImage')
    texture.image = image
    texture.interpolation = 'Closest'
    links.new(texture.outputs['Color'], shader.inputs['Base Color'])
    links.new(texture.outputs['Alpha'], shader.inputs['Alpha'])
    links.new(shader.outputs['BSDF'], output.inputs['Surface'])
    for x, node in enumerate([texture, shader, output]):
        node.location = (x * 300 - 300, 0)
    return material


_saved = {}


def reload_painted():
    """Reloads each painted texture saved since it was last read, such as from a pixel editor."""
    for image in bpy.data.images:
        if not image.name.startswith(PAINTED_PREFIX) or not image.filepath:
            continue
        path = bpy.path.abspath(image.filepath)
        if not os.path.exists(path):
            continue
        stamp = os.path.getmtime(path)
        if _saved.setdefault(path, stamp) != stamp:
            _saved[path] = stamp
            image.reload()
            for window in bpy.context.window_manager.windows:
                for area in window.screen.areas:
                    area.tag_redraw()
    return 1.0


class OBJECT_OT_vulcanus_prepare_painting(bpy.types.Operator):
    """Unwrap the piece on whole pixels and bake its materials into a texture to paint by hand"""
    bl_idname = 'object.vulcanus_prepare_painting'
    bl_label = 'Prepare for painting'
    bl_options = {'REGISTER', 'UNDO'}

    @classmethod
    def poll(cls, context):
        return context.mode == 'OBJECT' and context.active_object is not None

    def execute(self, context):
        try:
            path = prepare_for_painting(context.active_object, bpy.data.filepath)
        except PaintingError as error:
            self.report({'ERROR'}, str(error))
            return {'CANCELLED'}
        self.report({'INFO'}, f'Paint {path}, then save the pieces file to export.')
        return {'FINISHED'}


class VIEW3D_MT_vulcanus(bpy.types.Menu):
    bl_label = 'Vulcanus'

    def draw(self, context):
        self.layout.operator(OBJECT_OT_vulcanus_prepare_painting.bl_idname)


def draw_menu(self, context):
    self.layout.separator()
    self.layout.menu(VIEW3D_MT_vulcanus.__name__)


def register():
    bpy.utils.register_class(OBJECT_OT_vulcanus_prepare_painting)
    bpy.utils.register_class(VIEW3D_MT_vulcanus)
    bpy.types.VIEW3D_MT_object.append(draw_menu)
    if not bpy.app.background:
        bpy.app.timers.register(reload_painted, first_interval=1.0, persistent=True)


def unregister():
    if bpy.app.timers.is_registered(reload_painted):
        bpy.app.timers.unregister(reload_painted)
    bpy.types.VIEW3D_MT_object.remove(draw_menu)
    bpy.utils.unregister_class(VIEW3D_MT_vulcanus)
    bpy.utils.unregister_class(OBJECT_OT_vulcanus_prepare_painting)
