"""Slice each level's full.png into tile PNGs named like the JSON's pieces[].image.

Tile 'x-y.png' = cell at column x, row y of the grid (matches originGrid).
"""
import json
import sys
from pathlib import Path
from PIL import Image

root = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(".")

for level_dir in sorted(root.iterdir()):
    if not level_dir.is_dir():
        continue
    jsons = list(level_dir.glob("*.json"))
    pngs = list(level_dir.glob("*_full.png"))
    if not jsons or not pngs:
        continue
    data = json.loads(jsons[0].read_text())
    img = Image.open(pngs[0])
    w, h = img.size
    gw, gh = data["gridWidth"], data["gridHeight"]
    cw, ch = w / gw, h / gh

    tiles_dir = level_dir / "tiles"
    tiles_dir.mkdir(exist_ok=True)

    made = set()
    for p in data["pieces"]:
        ox, oy = p["originGrid"]["x"], p["originGrid"]["y"]
        name = p["image"]
        if name in made:
            continue
        made.add(name)
        # crop cell (ox, oy); PIL box is (left, upper, right, lower)
        box = (round(ox * cw), round(oy * ch), round((ox + 1) * cw), round((oy + 1) * ch))
        img.crop(box).save(tiles_dir / name)

    print(f"{level_dir.name}: {gw}x{gh}, {len(made)} tiles -> {tiles_dir}")
