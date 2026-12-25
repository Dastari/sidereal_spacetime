"""Writes the pictures of the reviewed planets as lossless WebP, the form the game loads.

The PNG files stay in the repository as the source and are not published. Every
picture is decoded again and compared before it is written, also the colour under
transparent pixels. A planet whose pictures all belong to an earlier one in the
catalogue takes them from there, so a planet and its moons load them once.

  python scripts/art_library/planet_pictures.py          pictures that are missing
  python scripts/art_library/planet_pictures.py --all    all of them again
"""
import argparse
import hashlib
import io
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCES = ROOT / "assets/reviewed-celestials/reviewed-planets"
CATALOG = ROOT / "packages/render/src/environment/reviewed-native-planet-catalog.json"


def kits(catalog):
    return [kit for planet in catalog for kit in (planet, planet.get("weather")) if kit]


def pictures(folder):
    """Name and content of the sources; a file Git LFS has not fetched counts by its pointer."""
    found = {}
    for path in sorted(folder.glob("*.png")):
        data = path.read_bytes()
        pointer = data.startswith(b"version https://git-lfs")
        found[path.name] = (data.split(b"sha256:")[1][:64].decode() if pointer
                            else hashlib.sha256(data).hexdigest())
    return found


def shared_folders(catalog, sources=SOURCES):
    """For every revision the one whose folder holds its pictures: itself or an earlier one."""
    known, result = {}, {}
    for revision in dict.fromkeys(kit["revision"] for kit in kits(catalog)):
        own = pictures(sources / revision)
        result[revision] = next(
            (base for base, held in known.items() if own and own.items() <= held.items()), revision)
        if result[revision] == revision:
            known[revision] = own
    return result


def encode(source):
    from PIL import Image

    image = Image.open(source)
    if image.mode not in ("RGB", "RGBA") or "icc_profile" in image.info or "gamma" in image.info:
        raise ValueError(f"{source}: only 8-bit RGB or RGBA without a colour profile")
    out = io.BytesIO()
    image.save(out, "WEBP", lossless=True, quality=100, method=6, exact=True)
    again = Image.open(io.BytesIO(out.getvalue()))
    if again.convert("RGBA").tobytes() != image.convert("RGBA").tobytes():
        raise ValueError(f"{source}: the WebP is not equal to its source")
    return out.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--all", action="store_true")
    every = parser.parse_args().all
    catalog = json.loads(CATALOG.read_text())
    folders = shared_folders(catalog)
    wanted = [path for revision in dict.fromkeys(folders.values())
              for path in sorted((SOURCES / revision).glob("*.png"))
              if every or not path.with_suffix(".webp").exists()]
    with ThreadPoolExecutor(4) as pool:
        for path, data in zip(wanted, pool.map(encode, wanted)):
            path.with_suffix(".webp").write_bytes(data)
    for kit in kits(catalog):
        kit["textureBaseURL"] = f"/reviewed-planets/{folders[kit['revision']]}/"
    CATALOG.write_text(json.dumps(catalog, indent=2, ensure_ascii=False) + "\n")
    print(f"{len(wanted)} pictures written")


if __name__ == "__main__":
    main()
