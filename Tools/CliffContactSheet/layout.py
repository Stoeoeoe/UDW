from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path.cwd()
ART = ROOT / "Assets/Core/World/Art"
SCREENSHOT = ROOT / "Screenshots/CliffCombinations.png"
TERRAIN = Image.open(ROOT / "Temp/cliff-combinations-render.png").convert("RGB")
ROCK = Image.open(ART / "CliffRockSide.png").convert("RGBA")
MOSS = Image.open(ART / "CliffGrowth.png").convert("RGBA")

if TERRAIN.size != (1296, 1600):
    raise ValueError("The contact sheet expects a nine-column, ten-row Unity render.")
if ROCK.size != (1024, 32) or MOSS.size != (64, 16):
    raise ValueError("The pairing grids expect 32 rock blocks and four moss blocks.")

BACKGROUND = "#202b25"
PANEL = "#2b3931"
TEXT = "#f3ead8"
MUTED = "#c2cdb6"
ACCENT = "#dae5a7"
FONT_DIR = Path("C:/Windows/Fonts")


def font(name, size):
    return ImageFont.truetype(str(FONT_DIR / name), size)


title = font("georgiab.ttf", 66)
section = font("georgiab.ttf", 38)
body = font("segoeui.ttf", 27)
caption = font("segoeuib.ttf", 23)
coordinates = font("consola.ttf", 23)
margin = 72
panel_width, panel_height = 288, 320
gutter = 10
row_height = panel_height + 46
grid_width = panel_width * 9 + gutter * 8
grid_top = 235
ramp_top = grid_top + 9 * row_height + 108
atlas_top = ramp_top + row_height + 102
vertical_atlas_top = atlas_top + 712
moss_atlas_top = vertical_atlas_top + 1224
sheet = Image.new("RGB", (grid_width + 2 * margin, moss_atlas_top + 337), BACKGROUND)
draw = ImageDraw.Draw(sheet)


def line(x, y, text, face=body, color=MUTED):
    draw.text((x, y), text, font=face, fill=color, anchor="lt")


line(margin, 56, "Cliff combinations", title, TEXT)
line(margin, 143, "81 height layouts rendered with Urdew Valley’s terrain and cliff shaders.")
line(margin, 185, "Read each label as NW NE / SW SE.  0 = low ground, 1 = one level up, 2 = two levels up.")


def terrain_panel(column, row, y, label):
    x = margin + column * (panel_width + gutter)
    left, top = column * 144, row * 160
    tile = TERRAIN.crop((left, top, left + 144, top + 160)).resize(
        (panel_width, panel_height), Image.Resampling.NEAREST
    )
    sheet.paste(tile, (x, y))
    draw.rectangle((x, y + panel_height, x + panel_width - 1, y + panel_height + 33), fill=PANEL)
    line(x + 12, y + panel_height + 5, label, coordinates, ACCENT)


for index in range(81):
    sw, se, nw, ne = [(index // 3**corner) % 3 for corner in range(4)]
    row, column = divmod(index, 9)
    terrain_panel(column, row, grid_top + row * row_height, f"{nw}{ne} / {sw}{se}")

line(margin, ramp_top - 91, "Ramp joins", section, TEXT)
line(margin, ramp_top - 38, "The three supported slopes meet a low ledge, a higher tier, and a taller wall beside the ramp.")
for column in range(9):
    direction = ("North", "East", "West")[column // 3]
    profile = ("low ledge", "upper tier", "tall side")[column % 3]
    terrain_panel(column, 9, ramp_top, f"{direction} / {profile}")

line(margin, atlas_top - 88, "Every atlas pairing", section, TEXT)
line(margin, atlas_top - 37, "Every compatible ordered pair. Rock joins are grouped by edge profile.")


def variant(atlas, number):
    size = atlas.height
    return atlas.crop((size * number, 0, size * (number + 1), size))


for vertical, top in ((False, atlas_top), (True, vertical_atlas_top)):
    first_bit, second_bit = (2, 3) if vertical else (1, 0)
    direction = "top to bottom" if vertical else "left to right"
    for profile in range(2):
        start_x = margin + profile * (grid_width // 2)
        line(start_x, top + 3, f"Rock · {direction} · profile {profile + 1}", caption, TEXT)
        first = [n for n in range(32) if (n // 2 >> first_bit) & 1 == profile]
        second = [n for n in range(32) if (n // 2 >> second_bit) & 1 == profile]
        for row, a in enumerate(first):
            for column, b in enumerate(second):
                x = start_x + column * 72
                y = top + 37 + row * (70 if vertical else 38)
                sheet.paste(variant(ROCK, a), (x, y))
                sheet.paste(variant(ROCK, b), (x, y + 32) if vertical else (x + 32, y))

line(margin, moss_atlas_top, "Moss · left to right", caption, TEXT)
for a in range(4):
    for b in range(4):
        pair = Image.new("RGBA", (32, 16), "#ada18c")
        pair.alpha_composite(variant(MOSS, a), (0, 0))
        pair.alpha_composite(variant(MOSS, b), (16, 0))
        pair = pair.resize((128, 64), Image.Resampling.NEAREST)
        sheet.paste(pair, (margin + 136 * b, moss_atlas_top + 35 + 70 * a))

sheet.save(SCREENSHOT, optimize=True)
print(f"{SCREENSHOT} ({sheet.width} × {sheet.height})")
