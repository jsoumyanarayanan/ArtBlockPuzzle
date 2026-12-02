"""Convert extracted Unity level bundles into game-ready web/levels/<slug>/
folders (level.json + image.jpg + thumb.jpg), merge with any existing levels,
sort easy->hard and renumber level_01..N.

Sources:
  puzzle_levels/extracted/         (10 remote a_* levels)
  puzzle_levels/bundled_extracted/ (25 asset-pack levels)
"""
import json, re, shutil
from pathlib import Path
from PIL import Image

ROOT = Path(r"C:/ArtBlockPuzzle/base")
LEVELS = ROOT / "game" / "web" / "levels"
STAGING = ROOT / "puzzle_levels" / "_staging_levels"
TMP = ROOT / "puzzle_levels" / "_migrate_tmp"
SOURCES = [ROOT / "puzzle_levels" / "extracted",
           ROOT / "puzzle_levels" / "bundled_extracted"]

IMG_MAX = 1280
THUMB_W = 280

def slugify(bundle_stem):
    s = re.sub(r"_assets_all_[0-9a-f]+$", "", bundle_stem)
    m = re.match(r"(.+?)_(\d+x\d+)$", s)
    if m:
        base, grid = m.group(1), m.group(2)
        base = re.sub(r"_\d+$", "", base)
        base = re.sub(r"[^a-z0-9]+", "_", base.lower()).strip("_")
        return f"{base}_{grid}"
    return re.sub(r"[^a-z0-9]+", "_", s.lower()).strip("_")[:40]

def save_jpg(img, path, max_w, quality):
    w, h = img.size
    if w > max_w:
        img = img.resize((max_w, round(h * max_w / w)), Image.LANCZOS)
    img.convert("RGB").save(path, "JPEG", quality=quality, optimize=True)

def find_level(d):
    jsons = [p for p in d.glob("*.json") if p.is_file()]
    pngs = [p for p in d.glob("*_full.png") if p.is_file()]
    if not jsons or not pngs:
        return None
    return jsons[0], pngs[0]

def main():
    if STAGING.exists():
        shutil.rmtree(STAGING)
    STAGING.mkdir(parents=True)

    # 1) convert every source bundle -> staging/<unique_dir>
    entries = []   # (gw, slug, srcdir)
    used_slugs = set()
    used_dirs = set()
    n = 0
    for src_root in SOURCES:
        for d in sorted(src_root.iterdir()):
            if not d.is_dir():
                continue
            found = find_level(d)
            if not found:
                continue
            jpath, ppath = found
            jl = json.loads(jpath.read_text(encoding="utf-8"))
            gw, gh = jl["gridWidth"], jl["gridHeight"]

            slug = slugify(d.name)
            s, i = slug, 2
            while s in used_slugs:
                s = f"{slug}_{chr(96 + i)}"; i += 1
            used_slugs.add(s)

            dirname = re.sub(r"[^a-z0-9]+", "_", d.name.lower()).strip("_")[:60]
            while dirname in used_dirs:
                dirname += "x"
            used_dirs.add(dirname)

            out = STAGING / dirname
            out.mkdir()
            jl["name"] = s
            (out / "level.json").write_text(json.dumps(jl, indent=4), encoding="utf-8")
            img = Image.open(ppath)
            save_jpg(img, out / "image.jpg", IMG_MAX, 85)
            save_jpg(img, out / "thumb.jpg", THUMB_W, 78)
            entries.append((gw, s, out))
            n += 1
            print(f"  {s:28s} {gw}x{gh}   <- {d.name[:50]}")
    print(f"converted {n} levels")

    # 2) sort easy -> hard (grid width, then slug)
    entries.sort(key=lambda e: (e[0], e[1]))

    # 3) stage final layout under TMP, then swap into LEVELS
    if TMP.exists():
        shutil.rmtree(TMP)
    TMP.mkdir()
    manifest = []
    for i, (gw, slug, src) in enumerate(entries, 1):
        m = re.search(r"_(\d+x\d+)$", slug)
        grid = m.group(1) if m else f"{gw}x{gw}"
        newname = f"level_{i:02d}_{grid}"
        dest = TMP / newname
        shutil.copytree(src, dest)
        jl = json.loads((dest / "level.json").read_text(encoding="utf-8"))
        jl["name"] = newname
        (dest / "level.json").write_text(json.dumps(jl, indent=4), encoding="utf-8")
        manifest.append(newname)

    for d in LEVELS.iterdir():
        if d.is_dir():
            shutil.rmtree(d)
    for d in TMP.iterdir():
        shutil.move(str(d), str(LEVELS / d.name))
    shutil.rmtree(TMP)
    shutil.rmtree(STAGING)

    (LEVELS / "manifest.json").write_text(json.dumps(manifest, indent=1), encoding="utf-8")
    print(f"\nmanifest: {len(manifest)} levels")
    for name in manifest:
        print(" ", name)

if __name__ == "__main__":
    main()
