"""Draws furnish-preview.test.ts's output: each floor's walls, doors (green), windows (blue), stairs (pink) and objects.

python render-furnished.py <project dir> <furnished.json> <out.png> [zoom] [wall height in tiles, default 3]
"""
import json, sys
from PIL import Image, ImageDraw

project, data_file, out_file = sys.argv[1:4]
zoom = int(sys.argv[4]) if len(sys.argv) > 4 else 3
WALL = float(sys.argv[5]) if len(sys.argv) > 5 else 3  # The kit's wall height, in tiles.
data = json.load(open(data_file, encoding='utf-8'))
T = data['tileSize']
objects = {o['id']: o for o in data['objects']}
tilesets = {t['id']: t for t in data['tilesets']}
sheets = {}
def sheet(tileset):
    if tileset['id'] not in sheets:
        sheets[tileset['id']] = Image.open(f"{project}/{tileset['spriteSheet'].removesuffix('.aseprite')}.png").convert('RGBA')
    return sheets[tileset['id']]

PAD = 3  # Rows above the plan for art that rises over the north wall.
panels = []
for floor in data['floors']:
    wall = floor['wall']; depth, width = len(wall), len(wall[0])
    image = Image.new('RGBA', (width * T, (depth + PAD) * T), (30, 30, 40, 255))
    draw = ImageDraw.Draw(image)
    def cell(x, y, **style): draw.rectangle([x * T, (y + PAD) * T, (x + 1) * T - 1, (y + PAD + 1) * T - 1], **style)
    for y in range(depth):
        for x in range(width): cell(x, y, fill=(90, 80, 70) if wall[y][x] else (200, 185, 150), outline=(0, 0, 0, 40))
    # A room's north wall rises WALL tiles above the floor line, as the bake's cutaway shows it.
    for y in range(1, depth):
        for x in range(width):
            if not wall[y][x] and wall[y - 1][x]:
                draw.rectangle([x * T, round((y + PAD - WALL) * T), (x + 1) * T - 1, (y + PAD) * T - 1], fill=(226, 206, 168))
    for o in floor['openings']: cell(o['x'], o['y'], fill=(60, 160, 60) if o['kind'] == 'door' else (90, 140, 220))
    if floor.get('stairsUp'): cell(floor['stairsUp']['x'], floor['stairsUp']['y'], outline=(255, 0, 255), width=2)
    bottom = lambda p: p['y'] + max(t['y'] for t in objects[p['objectId']]['tiles']) + 1
    # Rugs lie under everything; what stands on furniture is drawn over it.
    standing = sorted([p for p in floor['placed'] if not p.get('on') and not p.get('under')], key=bottom)
    rugs = [p for p in floor['placed'] if p.get('under')]
    for p in rugs + standing + [p for p in floor['placed'] if p.get('on')]:
        o = objects[p['objectId']]; tileset = tilesets[o['tilesetId']]; columns = tileset['columns']
        for t in o['tiles']:
            i = t['tileIndex']
            piece = sheet(tileset).crop((i % columns * T, i // columns * T, (i % columns + 1) * T, (i // columns + 1) * T))
            image.alpha_composite(piece, (round((p['x'] + t['x']) * T), round((p['y'] + t['y'] + PAD) * T)))
    image = image.resize((image.width * zoom, image.height * zoom), Image.NEAREST)
    ImageDraw.Draw(image).text((4, 4), f"{floor['building']} seed {floor['seed']} floor {floor['floor']}  "
                               f"did not fit: {[(u['rule'], u['missing'], u['reason']) for u in floor['unplaced']]}",
                               fill=(255, 255, 0))
    panels.append(image)
out = Image.new('RGBA', (max(p.width for p in panels), sum(p.height + 8 for p in panels)), (20, 20, 25, 255))
y = 0
for panel in panels:
    out.alpha_composite(panel, (0, y)); y += panel.height + 8
out.save(out_file)
print(out_file, out.size)
