"""Gives an object's blocking tiles collision: a rectangle around each tile's drawn pixels, or full when it is all drawn.
Leaves tiles that already have collision, and refuses tiles another object also uses.

python collide.py <project dir> <object id> <rows from the bottom that block, or all>
"""
import glob, json, sys
from PIL import Image

project, object_id, rows = sys.argv[1], sys.argv[2], sys.argv[3]
objects = [json.load(open(f, encoding='utf-8')) for f in glob.glob(f'{project}/**/*.object.json', recursive=True)]
target = next(o for o in objects if o['id'] == object_id)
tileset_file = next(f for f in glob.glob(f'{project}/**/*.vts', recursive=True)
                    if json.load(open(f, encoding='utf-8'))['id'] == target['tilesetId'])
tileset = json.load(open(tileset_file, encoding='utf-8'))
sheet = Image.open(f"{project}/{tileset['spriteSheet'].removesuffix('.aseprite')}.png").convert('RGBA')
tile = json.load(open(glob.glob(f'{project}/*.vproj')[0], encoding='utf-8'))['tileSize']
columns = tileset['columns']
depth = max(t['y'] for t in target['tiles']) + 1
first = 0 if rows == 'all' else depth - int(rows)
for t in target['tiles']:
    if t['y'] < first: continue
    index = t['tileIndex']
    others = [o['id'] for o in objects if o is not target and o['tilesetId'] == target['tilesetId']
              and any(u['tileIndex'] == index for u in o['tiles'])]
    if others: sys.exit(f'Tile {index} is also used by {others}; give it collision by hand.')
    entry = tileset['tiles'].setdefault(str(index), {})
    if 'collision' in entry:
        print(f'Tile {index} keeps its collision.'); continue
    sx, sy = index % columns * tile, index // columns * tile
    box = sheet.crop((sx, sy, sx + tile, sy + tile)).getchannel('A').getbbox()
    if not box: continue
    x0, y0, x1, y1 = box
    entry['collision'] = {'type': 'full'} if box == (0, 0, tile, tile) else {'type': 'complex', 'shapes': [{
        'id': 'rect-1', 'type': 'rectangle', 'x': x0 / tile, 'y': y0 / tile, 'width': (x1 - x0) / tile, 'height': (y1 - y0) / tile}]}
    print(f'Tile {index}: {entry["collision"]}')
with open(tileset_file, 'w', encoding='utf-8', newline='\n') as out:
    out.write(json.dumps(tileset, indent=2, ensure_ascii=False) + '\n')
