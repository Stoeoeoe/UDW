"""Build the Blender asset library of the Vulcanus material library.

Run by Vulcanus: blender -b --python build_material_library.py -- <request.json>
The request names the library file to write, the pixel density of a tile, the materials with their textures as PNG
files, and the asset library to register in the user's preferences. It also installs and enables Vulcanus's add-on
for the pieces files, `vulcanus_pieces.py` beside this script, so an update keeps it current.
"""
import json
import os
import sys
import uuid


import bpy

CATALOG_NAMESPACE = uuid.UUID('6f3c2b8e-5d0a-4c8e-9b1e-2a7d4f6c9e01')


def catalog_id(category):
    # Stable across rebuilds, so a catalog the user has opened stays the same one.
    return str(uuid.uuid5(CATALOG_NAMESPACE, category))


def build_material(entry, pixels_per_tile):
    image = bpy.data.images.load(entry['image'])
    image.name = entry['id']
    image.pack()
    material = bpy.data.materials.new(entry['id'])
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
    texture.projection = 'BOX'
    # The image repeats once every image width in tiles, as Vulcanus lays it on a building.
    mapping = nodes.new('ShaderNodeMapping')
    width, height = image.size
    mapping.inputs['Scale'].default_value = (pixels_per_tile / width, pixels_per_tile / height, pixels_per_tile / width)
    coordinates = nodes.new('ShaderNodeTexCoord')
    links.new(coordinates.outputs['Object'], mapping.inputs['Vector'])
    links.new(mapping.outputs['Vector'], texture.inputs['Vector'])
    links.new(texture.outputs['Color'], shader.inputs['Base Color'])
    links.new(shader.outputs['BSDF'], output.inputs['Surface'])
    for x, node in enumerate([coordinates, mapping, texture, shader, output]):
        node.location = (x * 300 - 600, 0)
    material.asset_mark()
    material.asset_data.description = entry['name']
    material.asset_data.catalog_id = catalog_id(entry['category'])
    material.asset_data.tags.new(entry['category'])
    draw_preview(material, image)


def draw_preview(material, image, size=128, repeats=2):
    """Show the texture repeated as the asset's preview: Blender cannot render one in the background."""
    width, height = image.size
    source = image.pixels[:]
    pixels = []
    for y in range(size):
        row = int(y * repeats * height / size) % height
        for x in range(size):
            column = int(x * repeats * width / size) % width
            start = 4 * (row * width + column)
            pixels.extend(source[start:start + 4])
    preview = material.preview_ensure()
    preview.image_size = (size, size)
    preview.image_pixels_float = pixels


def write_catalogs(directory, categories):
    lines = ['VERSION 1', '']
    lines += [f'{catalog_id(category)}:{category.capitalize()}:{category.capitalize()}' for category in categories]
    with open(f'{directory}/blender_assets.cats.txt', 'w', encoding='utf-8', newline='\n') as file:
        file.write('\n'.join(lines) + '\n')


def register_library(name, directory):
    libraries = bpy.context.preferences.filepaths.asset_libraries
    if any(os.path.normcase(os.path.normpath(library.path)) == os.path.normcase(os.path.normpath(directory))
           for library in libraries):
        return
    library = libraries.new(name=name, directory=directory)
    library.import_method = 'LINK'


def install_addon():
    # Blender's own install copies the add-on into the user's add-ons, replacing an older copy, and finds it there.
    bpy.ops.preferences.addon_install(
        filepath=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'vulcanus_pieces.py'), overwrite=True)
    bpy.ops.preferences.addon_enable(module='vulcanus_pieces')


def main():
    with open(sys.argv[sys.argv.index('--') + 1], encoding='utf-8') as file:
        request = json.load(file)
    bpy.ops.wm.read_homefile(use_empty=True)
    for entry in request['materials']:
        build_material(entry, request['pixelsPerTile'])
    write_catalogs(request['directory'], sorted({entry['category'] for entry in request['materials']}))
    bpy.ops.wm.save_as_mainfile(filepath=f"{request['directory']}/{request['file']}", compress=True)
    register_library(request['libraryName'], request['directory'])
    install_addon()
    bpy.ops.wm.save_userpref()


main()
