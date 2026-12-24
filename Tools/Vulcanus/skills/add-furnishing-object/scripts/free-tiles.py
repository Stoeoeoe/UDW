"""Lists free areas of a tileset sheet: fully transparent tiles that no object uses and that have no collision.

python free-tiles.py <project dir> <tileset .vts path relative to it> <width> <depth>
"""
import glob, json, sys
from PIL import Image

project, tileset_path, width, depth = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
tileset = json.load(open(f'{project}/{tileset_path}', encoding='utf-8'))
sheet = Image.open(f"{project}/{tileset['spriteSheet'].removesuffix('.aseprite')}.png").convert('RGBA')
tile = json.load(open(glob.glob(f'{project}/*.vproj')[0], encoding='utf-8'))['tileSize']
columns = tileset['columns']
used = {t['tileIndex'] for f in glob.glob(f'{project}/**/*.object.json', recursive=True)
        for o in [json.load(open(f, encoding='utf-8'))] if o['tilesetId'] == tileset['id'] for t in o['tiles']}
used |= {int(k) for k, v in tileset['tiles'].items() if 'collision' in v}

def free(x, y):
    box = (x * tile, y * tile, x * tile + tile, y * tile + tile)
    return y * columns + x not in used and sheet.crop(box).getchannel('A').getbbox() is None

rows = sheet.height // tile
areas = [(x, y) for y in range(rows - depth + 1) for x in range(columns - width + 1)
         if all(free(x + i, y + j) for i in range(width) for j in range(depth))]
print(f'{len(areas)} free {width} x {depth} areas (tile column, row):', areas[:60])
