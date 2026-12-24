"""Paints the paved floor materials from the artist's interior swatch palettes.

Each floor is a seamless 96 x 96 texture: slabs of mixed sizes laid on a grid that wraps at the edges, each slab in
one of the floor's tones with soft wear, some cracked, with joints along their right and bottom edges, a lit line above
the bottom joint, and gaps in both at random places.

    python floors.py <path to Aseprite.exe> [floor ...]

rewrites <floor>.aseprite, wherever it lies in the project, for the named floors, or for all of them.
"""
import random
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

SIZE = 96

FLOORS = {
    'stone_flagstones': dict(
        seed=224, unit=8, joint=(74, 63, 84), light=(134, 146, 146), crack=0.28,
        sizes=[(2, 2)] * 5 + [(3, 2), (2, 3), (3, 3), (4, 2), (2, 4)],
        tones=[((106, 114, 120), (92, 102, 109)), ((106, 114, 120), (92, 102, 109)),
               ((92, 102, 109), (82, 91, 99)), ((114, 122, 127), (101, 110, 116)), ((100, 109, 113), (88, 97, 103))]),
    'terracotta_floor': dict(
        seed=0, unit=8, joint=(122, 79, 66), light=(170, 118, 88), crack=0.15,
        sizes=[(2, 2)] * 12 + [(4, 2), (2, 4)],
        tones=[((146, 106, 85), (136, 97, 78)), ((155, 101, 71), (143, 92, 65)), ((155, 101, 71), (143, 92, 65)),
               ((140, 98, 76), (129, 90, 70)), ((161, 108, 77), (150, 99, 70))]),
    'terracotta_bricks': dict(
        seed=0, unit=8, joint=(122, 79, 66), light=(178, 126, 94), crack=0.08,
        sizes=[(1, 1)] * 4 + [(2, 1)] * 3 + [(1, 2)] * 3,
        tones=[((158, 86, 63), (146, 78, 58)), ((158, 86, 63), (146, 78, 58)), ((155, 101, 71), (143, 92, 65)),
               ((163, 106, 77), (151, 97, 70)), ((146, 106, 85), (136, 97, 78))]),
}


def layout(rnd, unit, sizes):
    """Slabs (x, y, width, height in pixels) covering the texture; a slab may wrap past an edge."""
    n = SIZE // unit
    owner = [[False] * n for _ in range(n)]
    slabs = []
    for uy in range(n):
        for ux in range(n):
            if owner[uy][ux]:
                continue
            options = sizes[:]
            rnd.shuffle(options)
            for w, h in options + [(2, 1), (1, 2), (1, 1)]:
                if not any(owner[(uy + y) % n][(ux + x) % n] for y in range(h) for x in range(w)):
                    break
            for y in range(h):
                for x in range(w):
                    owner[(uy + y) % n][(ux + x) % n] = True
            slabs.append((ux * unit, uy * unit, w * unit, h * unit))
    return slabs


def paint(seed, unit, sizes, tones, joint, light, crack):
    rnd = random.Random(seed)
    img = Image.new('RGB', (SIZE, SIZE))
    px = img.load()

    def put(x, y, colour):
        px[x % SIZE, y % SIZE] = colour

    def gaps(length):
        out = set()
        for _ in range(rnd.choice((0, 1, 1, 2)) + length // 24):
            start = rnd.randint(1, max(1, length - 4))
            out.update(range(start, start + rnd.randint(1, 3 if length > 8 else 1)))
        return out

    for ox, oy, w, h in layout(rnd, unit, sizes):
        tone, wear = rnd.choice(tones)
        for y in range(h):
            for x in range(w):
                put(ox + x, oy + y, tone)
        # Wear: soft blobs, more on bigger slabs, smaller on small ones.
        big = min(w, h) > 8
        for _ in range(rnd.randint(1 if big else 0, max(1, w * h // 160))):
            bw, bh = rnd.randint(2, 4 if big else 2), rnd.randint(1, 3 if big else 2)
            bx, by = rnd.randint(1, max(1, w - bw - 2)), rnd.randint(1, max(1, h - bh - 3))
            for y in range(bh):
                for x in range(bw):
                    if not (x in (0, bw - 1) and y in (0, bh - 1) and rnd.random() < 0.6):
                        put(ox + bx + x, oy + by + y, wear)
        # A crack from the top or left edge inward, lit on its lower side.
        if rnd.random() < crack:
            if rnd.random() < 0.5:
                x, y, step = rnd.randint(3, w - 5), 0, (rnd.choice((-1, 1)), 1)
            else:
                x, y, step = 0, rnd.randint(3, h - 5), (1, rnd.choice((-1, 1)))
            for _ in range(rnd.randint(4, 7) if big else rnd.randint(2, 3)):
                if not (0 <= x <= w - 3 and 0 <= y <= h - 4):
                    break
                put(ox + x, oy + y, joint)
                put(ox + x, oy + y + 1, light if rnd.random() < 0.6 else wear)
                if rnd.random() < 0.6:
                    x += step[0]
                if rnd.random() < 0.6:
                    y += step[1]
                else:
                    x += step[0]
        # Joints along the right and bottom edges with gaps; a lit line above the bottom joint.
        skip = gaps(h - 1)
        for y in range(h - 1):
            if y not in skip:
                put(ox + w - 1, oy + y, joint)
        unlit = gaps(w - 1)
        for x in range(w):
            put(ox + x, oy + h - 1, joint)
            if x < w - 1 and x not in unlit:
                put(ox + x, oy + h - 2, light)
    return img


def main():
    aseprite, names = sys.argv[1], sys.argv[2:] or list(FLOORS)
    project = Path(__file__).resolve().parents[2]
    with tempfile.TemporaryDirectory() as temp:
        for name in names:
            png = Path(temp) / f'{name}.png'
            paint(**FLOORS[name]).save(png)
            target = next(project.rglob(f'{name}.aseprite'))
            subprocess.run([aseprite, '-b', str(png), '--save-as', str(target)], check=True,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


if __name__ == '__main__':
    main()
