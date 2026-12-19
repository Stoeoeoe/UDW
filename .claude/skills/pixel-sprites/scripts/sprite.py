"""Text sprites to PNG, with style checks and previews.

  python sprite.py render A.sprite [B.sprite ...] --out DIR [--preview sheet.png] [--scale 8] [--with ref.png ...]
  python sprite.py from-png image.png --name NAME [--auto-outline]

Format (see SKILL.md):
  sprite NAME WxH
  outline auto            optional; fills clear pixels beside a material with that material's outline
  a=teal.0 b=teal.1 c=#2a1f3c d=teal.glint   any number per line; '.' is always clear
  grid
  <H rows of W key characters>
Lines starting with ';' are comments.
"""
import argparse, json, os, sys
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
PALETTE = json.load(open(os.path.join(HERE, '..', 'palette.json'), encoding='utf-8'))['materials']
SIDES = ((0, 1), (0, -1), (1, 0), (-1, 0))
KEY_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@$%&*+-?!<>'


def hex_rgba(text):
    text = text.lstrip('#')
    if len(text) not in (6, 8): raise ValueError(f'bad colour #{text}')
    rgba = tuple(int(text[i:i + 2], 16) for i in range(0, len(text), 2))
    return rgba if len(rgba) == 4 else rgba + (255,)


def resolve(value):
    """A key value to (rgba, material, role); role is a shade index, 'out', 'glint' or None for raw colours."""
    if value == 'clear': return (0, 0, 0, 0), None, None
    if value.startswith('#'): return hex_rgba(value), None, None
    name, _, role = value.partition('.')
    if name not in PALETTE: raise ValueError(f'unknown material {name!r}')
    m = PALETTE[name]
    if role == 'out': return hex_rgba(m['outline']), name, 'out'
    if role == 'glint':
        if 'glint' not in m: raise ValueError(f'{name} has no glint')
        return hex_rgba(m['glint']), name, 'glint'
    i = int(role)
    if not 0 <= i < len(m['shades']): raise ValueError(f'{name} has shades 0..{len(m["shades"]) - 1}, not {i}')
    return hex_rgba(m['shades'][i]), name, i


def parse(text):
    name, size, outline, keys, rows, in_grid = None, None, None, {'.': 'clear'}, [], False
    for n, raw in enumerate(text.splitlines(), 1):
        line = raw.rstrip()
        if in_grid:
            if line and not line.startswith(';'): rows.append(line)
            continue
        line = line.split(';')[0].strip()
        if not line: continue
        words = line.split()
        if words[0] == 'sprite':
            name = words[1]; w, h = words[2].lower().split('x'); size = (int(w), int(h))
        elif words[0] == 'outline':
            outline = words[1:] or ['auto']
        elif words[0] == 'grid':
            in_grid = True
        else:
            for token in words:
                k, eq, v = token.partition('=')
                if not eq or len(k) != 1: raise ValueError(f'line {n}: expected k=value, got {token!r}')
                keys[k] = v
    if not name or not size: raise ValueError('missing "sprite NAME WxH" line')
    w, h = size
    if len(rows) != h: raise ValueError(f'{name}: {len(rows)} grid rows, expected {h}')
    for y, row in enumerate(rows):
        if len(row) != w: raise ValueError(f'{name}: row {y} has {len(row)} pixels, expected {w}')
        for x, k in enumerate(row):
            if k not in keys: raise ValueError(f'{name}: unknown key {k!r} at {x},{y}')
    return name, size, outline, keys, rows


def render(text):
    """Returns (name, image, warnings)."""
    name, (w, h), outline, keys, rows = parse(text)
    resolved = {k: resolve(v) for k, v in keys.items()}
    img = Image.new('RGBA', (w, h)); px = img.load(); material = {}
    for y, row in enumerate(rows):
        for x, k in enumerate(row):
            rgba, mat, role = resolved[k]; px[x, y] = rgba
            if rgba[3]: material[x, y] = (mat, role)
    outlined = set(p for p, (_, role) in material.items() if role == 'out')
    if outline:
        fallback = hex_rgba(outline[1]) if len(outline) > 1 else None
        for y in range(h):
            for x in range(w):
                if px[x, y][3]: continue
                for dx, dy in SIDES:
                    n = (x + dx, y + dy)
                    if n in material and material[n][1] != 'out':
                        mat = material[n][0]
                        colour = hex_rgba(PALETTE[mat]['outline']) if mat else fallback
                        if colour: px[x, y] = colour; outlined.add((x, y)); break
    return name, img, check(name, img, keys, rows, resolved, outlined)


def luminance(c): return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]


def distinct(a, b):
    """Tones closer than this read as one cluster; the reference varies its roof tiles with such near twins."""
    return max(abs(a[i] - b[i]) for i in range(3)) > 24


def check(name, img, keys, rows, resolved, outlined):
    warnings = []
    used = set(''.join(rows))
    unused = sorted(k for k in keys if k not in used and k != '.')
    if unused: warnings.append(f'unused keys {"".join(unused)}')
    raw = sorted(k for k, (rgba, mat, _) in resolved.items() if rgba[3] and mat is None and k in used)
    if raw: warnings.append(f'raw hex keys {"".join(raw)}: consider a palette material')
    px = img.load(); w, h = img.size
    body = [(x, y) for y in range(h) for x in range(w) if px[x, y][3] and (x, y) not in outlined]
    specks = []
    for x, y in body:
        if resolved[rows[y][x]][2] == 'glint': continue
        around = [(x + dx, y + dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1) if (dx or dy)]
        inside = [p for p in around if 0 <= p[0] < w and 0 <= p[1] < h and px[p][3] and p not in outlined]
        if len(inside) == 8 and all(distinct(px[p], px[x, y]) for p in inside): specks.append((x, y))
    if specks: warnings.append(f'{len(specks)} lone speck(s), e.g. {specks[:4]}: texture should come in 2+ px clusters; single pixels only for deliberate holes, rivets or glints')
    if len(body) >= 16:
        cut = sorted(x + y for x, y in body)[len(body) // 2]
        lit = [luminance(px[p]) for p in body if p[0] + p[1] < cut]
        dark = [luminance(px[p]) for p in body if p[0] + p[1] > cut]
        if lit and dark and sum(lit) / len(lit) < sum(dark) / len(dark) + 4:
            warnings.append('upper-left is not lit brighter than lower-right: check the light direction '
                            '(tiling textures and open containers can trip this)')
    return warnings


def sheet(images, scale, bg=(170, 175, 160, 255)):
    pad = 2; w = sum(i.width for i in images) + pad * (len(images) + 1); h = max(i.height for i in images) + pad * 2
    out = Image.new('RGBA', (w, h), bg); x = pad
    for i in images: out.alpha_composite(i, (x, h - pad - i.height)); x += i.width + pad
    return out.resize((w * scale, h * scale), Image.NEAREST)


def from_png(path, name, auto_outline):
    img = Image.open(path).convert('RGBA'); px = img.load(); w, h = img.size
    lookup = {}
    for mat, m in PALETTE.items():
        for i, s in enumerate(m['shades']): lookup.setdefault(hex_rgba(s), f'{mat}.{i}')
        lookup.setdefault(hex_rgba(m['outline']), f'{mat}.out')
        if 'glint' in m: lookup.setdefault(hex_rgba(m['glint']), f'{mat}.glint')
    colours = sorted({px[x, y] for y in range(h) for x in range(w) if px[x, y][3]}, key=luminance)
    values = {c: lookup.get(c, '#%02x%02x%02x' % c[:3] + ('' if c[3] == 255 else '%02x' % c[3])) for c in colours}

    def write(skip):
        keyed = [c for c in colours if c not in skip]
        key = dict(zip(keyed, KEY_CHARS))
        lines = [f'sprite {name} {w}x{h}'] + (['outline auto'] if skip else [])
        pairs = [f'{key[c]}={values[c]}' for c in keyed]
        lines += [' '.join(pairs[i:i + 6]) for i in range(0, len(pairs), 6)] + ['grid']
        lines += [''.join('.' if not px[x, y][3] or px[x, y] in skip else key[px[x, y]] for x in range(w)) for y in range(h)]
        return '\n'.join(lines) + '\n'

    if auto_outline:
        outs = {c for c in colours if values[c].endswith('.out')}
        candidate = write(outs)
        if outs and render(candidate)[1].tobytes() == img.tobytes(): return candidate
        if outs: print('auto outline does not reproduce this sprite; keeping explicit outlines', file=sys.stderr)
    return write(set())


def main():
    ap = argparse.ArgumentParser(); sub = ap.add_subparsers(dest='cmd', required=True)
    r = sub.add_parser('render'); r.add_argument('files', nargs='+'); r.add_argument('--out', required=True)
    r.add_argument('--preview'); r.add_argument('--scale', type=int, default=8); r.add_argument('--with', nargs='*', default=[])
    f = sub.add_parser('from-png'); f.add_argument('png'); f.add_argument('--name', required=True); f.add_argument('--auto-outline', action='store_true')
    a = ap.parse_args()
    if a.cmd == 'from-png':
        sys.stdout.write(from_png(a.png, a.name, a.auto_outline)); return
    os.makedirs(a.out, exist_ok=True); images = []
    for path in a.files:
        name, img, warnings = render(open(path, encoding='utf-8').read())
        img.save(os.path.join(a.out, name + '.png')); images.append(img)
        print(f'{name}: {img.width}x{img.height}' + ''.join(f'\n  ! {m}' for m in warnings))
    if a.preview:
        sheet(images + [Image.open(p).convert('RGBA') for p in a.__dict__['with']], a.scale).save(a.preview)


if __name__ == '__main__':
    main()
