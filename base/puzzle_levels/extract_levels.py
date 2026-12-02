import sys, json
from pathlib import Path
import UnityPy

src = Path(sys.argv[1])
out_root = Path(sys.argv[2])

for bundle in sorted(src.glob("*.bundle")):
    name = bundle.stem
    out = out_root / name
    out.mkdir(parents=True, exist_ok=True)
    env = UnityPy.load(str(bundle))
    counts = {}
    for obj in env.objects:
        t = obj.type.name
        counts[t] = counts.get(t, 0) + 1
        try:
            if t == "TextAsset":
                data = obj.read()
                (out / f"{data.m_Name}.json").write_bytes(data.m_Script.encode("utf-8", "replace") if isinstance(data.m_Script, str) else bytes(data.m_Script))
            elif t == "Texture2D":
                data = obj.read()
                img = data.image
                img.save(out / f"{data.m_Name}_full.png")
            elif t == "Sprite":
                data = obj.read()
                # sprite texture is a sub-rect of its texture; export via image
                try:
                    img = data.image
                    img.save(out / f"sprite_{data.m_Name}_{obj.path_id}.png")
                except Exception as e:
                    print(f"  sprite export fail {name}: {e}")
        except Exception as e:
            print(f"  {t} export fail {name}: {e}")
    print(name, counts)
