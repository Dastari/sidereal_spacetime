"""Prepare one app's published runtime assets and explicitly public help only."""
from pathlib import Path
import argparse
import filecmp
import fnmatch
import gzip
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1]
# Source -> public URL. Internal docs, ledgers and references are not public.
PUBLIC_HELP = {
    "client": {},
    "dashboard": {"docs/public/shipyard.md": "help/shipyard.md"},
}
# Publication is explicit. Only these `assets/runtime` entries (files or whole
# directories) are copied into an app's public tree; anything else written into
# `assets/runtime` (review packages, preview builds, rebuild experiments) stays
# private until it is listed here.
PUBLISHED_RUNTIME = (
    "assembly/floor-manifest.json",
    "assembly/floor",
    "crew",
    "ui",
    "equipment",
    "environment",
    "materials",
    "planets",
    "voxels",
    "ship-components/r004",
    "ship-components/icons-r001",
    "ship-components/pictures-r001",
    "ship-components/covers-r001",
    "ship-components/look-r001",
    "currencies/r001",
    "ship-kit/r002",
    # Relief and paint of the plates of a ship built from layers (#509).
    "ship-structure/r002",
    # Relief of every material, for the one surface shader (#2969). Loaded only when it is switched on.
    "surface/r001",
    # Marks that hits leave, a set for each material (#3024). Loaded only when they are switched on.
    "surface-marks/r001",
    "ship-objects/r001",
    "ship-objects/freight-r003",
    "ship-objects/freight-far-r003",
    # Pictures of ship furniture for the ship builder (#985).
    "ship-objects/icons-r001",
    "ship-objects/airlock-r001/eva-propellant.glb",
    # What a lost ship leaves in space (#981).
    "ship-objects/salvage-r002/debris.glb",
    "ship-logic/r001",
    "station/cameras-r001",
    # Frames of screens that stand free (#2588).
    "station/screen-frames-r001",
    # Jump drives of large ships and their quantum fuel tanks (#248).
    "jump-drive/r002",
    "ship-lamps/r001",
    "ship-cameras/r001",
    # Ore that floats in space and the crate in a rock (#1180).
    "mining/r001",
    "mining/r002",
    # What people set down with a skill: beacon, medical case, air tanks, bench (#1465).
    "equipment/skill-gear-r001",
    # Guns and mounts of ships and stations (#761), and their machines (#858).
    "gun-kit/r002",
    "machine-kit/r004",
    "station/drones-r001",
    "station/kit-r001",
    "station/furnish-r008",
    "station/technology-r001",
    "station/armoury-r001",
    "station/armoury-far-r001",
    "ship-access/r002",
    "wayfarer-access/r003",
    "hull-access/r002",
    # Belts, goods and machines of the test factory in the training station (#469).
    "factory",
    "ship-study/wayfarer-authored-r001",
    "ship-study/wayfarer-details-r001",
    "ship-study/wayfarer-object-lighting-r002",
    "ship-study/wayfarer-dorsal-r001",
    "ship-study/template-authored-r001",
    "construction/boundary-r001",
    "construction/boundary-r004",
    "construction/floor-finishes",
    # Only the unique GLBs of the pressure room publish to the
    # client; its wall/floor/roof/door files are exact SHA-256 copies of
    # boundary-r004, assembly/floor/r002, roof-r001 and boundary-r001 (24.9 MB,
    # #759). Source files and pins stay intact; dashboard keeps full folders
    # for its art atlas.
    "construction/pressure-room-r006/contact.glb",
    "construction/pressure-room-r006/gasket.glb",
    "construction/pressure-room-r006/junction.glb",
    "construction/roof-r001",
    "construction/doorway250-r004/frame.glb",
    "construction/doorway250-r004/gasket.glb",
    "construction/doorway250-r004/leaf.glb",
    "construction/doorway250-r004/seat.glb",
)
# Dashboard-only runtime asset manifests: `inset250-v1` construction previews
# (`complex-preview-r000` and `inset250-r000`, 691 MB across 1,332 GLBs) used
# only by the dashboard art atlas and review layouts, never by live ships or
# stations (#759). Discovered from their manifests instead of hand-written lists.
DASHBOARD_ONLY_MANIFESTS = (
    "packages/content/src/construction-complex-visuals.json",
    "packages/content/src/construction-inset-visuals.json",
)
# Full native review-room folders kept on dashboard only for atlas entries
# whose duplicate wall/floor/roof/door GLBs are omitted from the client (#759).
DASHBOARD_ONLY_RUNTIME = (
    "ship-study/wayfarer-object-lighting-r001",
    "construction/pressure-room-r006",
    "construction/stairs-r000-a003",
    "construction/traversal-r000-a003",
)
# Review renders that sit beside published assets but are never fetched.
# Patterns match paths relative to `assets/runtime`.
UNPUBLISHED_PATTERNS = (
    "crew/study-v2-r001",
    "crew/study-v2-r002",
    "crew/refit-r001",
    "crew/flightline-r00[1-4]",
    "crew/browser-*.png",
    "crew/looks/views",
    "equipment/equipment-review.glb",
    "equipment/browser-review.png",
    "equipment/contact-sheet.png",
    "equipment/icons/contact-sheet.png",
)
# Both clients load the WebP skies. Keep the source PNGs out of published assets.
UNPUBLISHED_SKIES = (
    "environment/orion-veil-v1.png",
    "environment/veil-nebula-v1.png",
)
ASSET_REFERENCE = re.compile(r'"/assets/([^"?#]+)')


def _unpublished(relative: str) -> bool:
    parts = relative.split("/")
    return any(
        fnmatch.fnmatch("/".join(parts[: len(pattern.split("/"))]), pattern)
        for pattern in UNPUBLISHED_PATTERNS
    )


def _manifest_runtime_entries(
    root: Path, manifests: tuple[str, ...]
) -> tuple[str, ...]:
    entries: list[str] = []
    seen: set[str] = set()
    for rel_manifest in manifests:
        manifest_path = root / rel_manifest
        if not manifest_path.is_file():
            raise FileNotFoundError(
                f"Runtime asset manifest missing: {rel_manifest}"
            )
        data = json.loads(manifest_path.read_text())
        for part in data.get("parts", ()):
            url = part.get("url", "")
            if not isinstance(url, str) or not url.startswith("/assets/"):
                raise ValueError(
                    f"Unsupported asset URL in {rel_manifest}: {url!r}"
                )
            relative = url[len("/assets/"):].split("?", 1)[0].split("#", 1)[0]
            parts = Path(relative).parts
            if not relative or relative.startswith("/") or ".." in parts:
                raise ValueError(
                    f"Invalid asset path in {rel_manifest}: {url!r}"
                )
            if relative not in seen:
                seen.add(relative)
                entries.append(relative)
    return tuple(entries)


def published_runtime_entries(
    app: str = "client", root: Path = ROOT
) -> tuple[str, ...]:
    if app not in PUBLIC_HELP:
        raise ValueError("Unknown app")
    if app == "dashboard":
        return (
            PUBLISHED_RUNTIME
            + DASHBOARD_ONLY_RUNTIME
            + _manifest_runtime_entries(root, DASHBOARD_ONLY_MANIFESTS)
        )
    return PUBLISHED_RUNTIME


def superseded_crew_files(root: Path = ROOT) -> set[str]:
    """Crew files that later revisions replaced: `crewStudyUrl` never names the old ones.

    Refitted bodies and garments come from the refit, all animations from their own pack.
    """
    content = root / "packages/content/src"
    names = ("crew-study", "crew-refit", "crew-anims")
    if not all((content / f"{name}.catalog.json").is_file() for name in names):
        return set()
    study, refit, anims = (
        json.loads((content / f"{name}.catalog.json").read_text()) for name in names
    )
    old = {f"crew/{study['revision']}/{file}" for file in (*refit["files"], *anims["packs"])}
    return old | {f"crew/{refit['revision']}/{file}" for file in anims["packs"]}


CREW_MODEL = re.compile(r"crew/(?:[a-z0-9-]+-r\d+/(?:parts|items)/.+\.(?:glb|glb\.pack)|components/[^/]+\.glb)$")


def crew_models_in_use(root: Path = ROOT) -> set[str] | None:
    """Published paths of the crew models the game can ask for, told by the code that asks."""
    if not (root / "packages/content/src/crew-study.ts").is_file():
        return None
    told = subprocess.run(
        [str(ROOT / "node_modules/.bin/tsx"), str(ROOT / "scripts/crew-model-urls.ts")],
        cwd=ROOT, check=True, capture_output=True, text=True).stdout
    return {unquote(url).removeprefix("/assets/") for url in json.loads(told)}


def drop_unused_crew_models(desired: dict[str, Path], used: set[str]) -> None:
    """Leaves out old models and unpacked doubles (#759). A model that is missing stops the build."""
    missing = used - desired.keys()
    if missing:
        raise RuntimeError("The game asks for crew models that are not published:\n" + "\n".join(sorted(missing)))
    for path in [path for path in desired if CREW_MODEL.match(path) and path not in used]:
        del desired[path]


_TEMP_PREFIX = ".prepare-tmp-"
_INLINE_COMPARE_BYTES = 65536


def _collect_published_files(
    runtime: Path, app: str = "client", root: Path | None = None
) -> dict[str, Path]:
    resolved_root = root if root is not None else runtime.parents[1]
    desired: dict[str, Path] = {}
    for entry in published_runtime_entries(app, resolved_root):
        source = runtime / entry
        if source.is_file():
            desired[entry] = source
        elif source.is_dir():
            for folder, dirnames, filenames in os.walk(source):
                folder_path = Path(folder)
                base = folder_path.relative_to(runtime).as_posix()
                dirnames[:] = [
                    name for name in dirnames
                    if not _unpublished(f"{base}/{name}")
                ]
                for name in filenames:
                    relative = f"{base}/{name}"
                    if _unpublished(relative):
                        continue
                    desired[relative] = folder_path / name
        else:
            raise FileNotFoundError(f"Published runtime entry missing: {entry}")
    desired.update(_hand_technology_assets(resolved_root, resolved_root / ".runtime/hand-technology"))
    for sky in UNPUBLISHED_SKIES:
        desired.pop(sky, None)
    if app == "client":
        for unused in superseded_crew_files(resolved_root):
            desired.pop(unused, None)
        used = crew_models_in_use(resolved_root)
        if used is not None:
            drop_unused_crew_models(desired, used)
    return desired


def _collect_directory_files(source_dir: Path) -> dict[str, Path]:
    desired: dict[str, Path] = {}
    if not source_dir.is_dir():
        return desired
    for folder, _dirnames, filenames in os.walk(source_dir):
        folder_path = Path(folder)
        for name in filenames:
            file_path = folder_path / name
            desired[file_path.relative_to(source_dir).as_posix()] = file_path
    return desired


def _same_file(source: Path, target: Path) -> bool:
    if target.is_symlink() or not target.is_file():
        return False
    src_stat = source.stat()
    dst_stat = target.stat()
    if src_stat.st_size != dst_stat.st_size:
        return False
    if src_stat.st_size <= _INLINE_COMPARE_BYTES:
        return source.read_bytes() == target.read_bytes()
    if src_stat.st_mtime_ns == dst_stat.st_mtime_ns:
        return True
    return filecmp.cmp(source, target, shallow=False)


def _remove_path(path: Path) -> None:
    if path.is_symlink() or path.is_file():
        path.unlink()
    elif path.is_dir():
        shutil.rmtree(path)


def _ensure_parent_dirs(target_root: Path, target: Path) -> None:
    current = target_root
    for part in target.relative_to(target_root).parts[:-1]:
        current = current / part
        if current.is_symlink() or current.is_file():
            current.unlink()
        current.mkdir(exist_ok=True)


def _atomic_copy(source: Path, target_root: Path, target: Path) -> None:
    _ensure_parent_dirs(target_root, target)
    if target.is_dir() and not target.is_symlink():
        shutil.rmtree(target)
    fd, temp_name = tempfile.mkstemp(prefix=_TEMP_PREFIX, dir=target.parent)
    os.close(fd)
    temp_path = Path(temp_name)
    try:
        shutil.copy2(source, temp_path)
        os.replace(temp_path, target)
    except Exception:
        if temp_path.exists() or temp_path.is_symlink():
            temp_path.unlink()
        raise


def _sync_tree(target_root: Path, desired: dict[str, Path]) -> dict[str, int]:
    """Synchronize `target_root` in place without deleting unchanged files or directories."""
    stats = {"added": 0, "updated": 0, "removed": 0}
    if not desired:
        if target_root.exists() or target_root.is_symlink():
            _remove_path(target_root)
            stats["removed"] += 1
        return stats
    if target_root.is_symlink() or target_root.is_file():
        target_root.unlink()
    target_root.mkdir(parents=True, exist_ok=True)
    for relative, source in desired.items():
        target = target_root / relative
        existed = target.is_file() and not target.is_symlink()
        if existed and _same_file(source, target):
            continue
        _atomic_copy(source, target_root, target)
        stats["updated" if existed else "added"] += 1
    for folder, dirnames, filenames in os.walk(target_root, topdown=False):
        folder_path = Path(folder)
        for name in filenames:
            file_path = folder_path / name
            relative = file_path.relative_to(target_root).as_posix()
            if relative not in desired or file_path.is_symlink():
                file_path.unlink()
                stats["removed"] += 1
        for name in dirnames:
            dir_path = folder_path / name
            if dir_path.is_symlink():
                dir_path.unlink()
                stats["removed"] += 1
            else:
                try:
                    dir_path.rmdir()
                except OSError:
                    pass
    return stats


def _hand_technology_assets(root: Path, output: Path) -> dict[str, Path]:
    """Stage one GLB per selected look and distance, with a shared sibling glTF buffer."""
    files = {}
    for file in sorted((root / "packages/content/src/hand-technology").glob("*.json")):
        family = json.loads(file.read_text())
        archive = (root / "assets/source/crew/technology" / (file.stem + ".kit.gz")).read_bytes()
        if len(archive) != family["bytes"] or hashlib.sha256(archive).hexdigest() != family["sha256"]:
            raise ValueError(f"Handheld archive differs from {file.name}")
        data, cursor = gzip.decompress(archive), 0
        for piece in family["pieces"]:
            name = piece["file"]
            relative = "crew/first-guns-r001/items/tech/" + name
            if not re.fullmatch(r"[a-z0-9_]+(?:\.t[1-5])?(?:\.lod1)?\.(glb|bin)", name) or relative in files:
                raise ValueError(f"Invalid or duplicate handheld asset {name}")
            block = data[cursor:cursor + piece["bytes"]]
            if len(block) != piece["bytes"] or hashlib.sha256(block).hexdigest() != piece["sha256"]:
                raise ValueError(f"Handheld asset differs from {name}")
            path = output / piece["sha256"] / name
            if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != piece["sha256"]:
                path.parent.mkdir(parents=True, exist_ok=True)
                with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as staged:
                    staged.write(block)
                os.replace(staged.name, path)
            files[relative] = path
            cursor += len(block)
        if cursor != len(data):
            raise ValueError(f"Incomplete handheld archive {file.name}")
    return files


def _fleet_assets(root: Path, output: Path) -> dict[str, Path]:
    """Only ship catalog models and their shared maps enter the app build."""
    manifest = json.loads((root / "packages/render/src/prefab-ship/orbital-kit.json").read_text())
    archive = (root / "assets/source/ship-kit/orbital-r001/orbital.kit.gz").read_bytes()
    if hashlib.sha256(archive).hexdigest() != manifest["sha256"]:
        raise ValueError("Fleet source differs from its pinned archive")
    data = gzip.decompress(archive)
    catalog = json.loads((root / "packages/content/src/ship-components.v1.json").read_text())
    wanted = set()
    for component in catalog["components"]:
        # Lamps and cameras outside have files of their own (ship-lamps/, ship-cameras/).
        if component["kind"] in ("front-light", "spot-light", "outside-camera"):
            continue
        prefix = "drive." if component["family"] == "propulsion" else "module."
        wanted.add(component["id"] if component["kind"] == "reactor" else prefix + component["id"])
    wanted.update(p["id"] for p in manifest["pieces"] if p["id"].startswith("bow."))
    # Better technologies with a model of their own. A client loads one only when a ship or a shop shows it.
    wanted.update(p["id"] for p in manifest["pieces"] if re.match(r"reactor\.t[2-5]\.", p["id"]))
    wanted.update(p["id"] for p in manifest["pieces"] if p["id"].startswith("far.reactor."))
    # Ship roofs share the pinned kit with remote exteriors. The inverted
    # belly sump belongs to a different (review-only) assembly.
    wanted.update("dorsal." + piece for piece in (
        "ridge", "ramp", "clamp", "armor", "grille", "hatch", "rail", "radiator", "salvage", "blower"
    ))
    wanted.update(("access.passage", "access.seal"))
    # Reuse only the replacement props with an existing authored source frame.
    study = json.loads((root / "assets/runtime/ship-study/wayfarer-authored-r001/manifest.json").read_text())
    props = {p["id"] for p in study.get("pieces", []) if p["id"].startswith("prop.props_")}
    wanted.update(p["id"] for p in manifest["pieces"] if p["id"] in props)
    files = {}

    def stage(block: bytes, digest: str) -> None:
        if hashlib.sha256(block).hexdigest() != digest:
            raise ValueError("Fleet asset digest mismatch")
        path = output / (digest + ".bin")
        path.write_bytes(block)
        files["ship-components/fleet/plain/" + path.name] = path

    cursor = 512 * 512 * 4 * 3
    stage(data[:cursor], manifest["surfaceSha256"])
    for piece in manifest["pieces"]:
        end = cursor + piece["bytes"]
        if piece["id"] in wanted:
            stage(data[cursor:end], piece["sha256"])
            wanted.remove(piece["id"])
        cursor = end
    if wanted or cursor != len(data):
        raise ValueError(f"Incomplete fleet art: {sorted(wanted)}")
    # Each technology family is independent. Never publish the whole archive.
    used = {piece["id"] for piece in manifest["pieces"]}
    for file in sorted((root / "packages/content/src/technology-art").glob("*.json")):
        family = json.loads(file.read_text())
        archive = (root / "assets/source/ship-kit/technology" / (file.stem + ".kit.gz")).read_bytes()
        if len(archive) != family["bytes"] or hashlib.sha256(archive).hexdigest() != family["sha256"]:
            raise ValueError(f"Technology archive differs from {file.name}")
        data, cursor = gzip.decompress(archive), 0
        for piece in family["pieces"]:
            if piece["id"] in used:
                raise ValueError(f"Repeated technology model {piece['id']}")
            used.add(piece["id"])
            stage(data[cursor:cursor + piece["bytes"]], piece["sha256"])
            cursor += piece["bytes"]
        if cursor != len(data):
            raise ValueError(f"Incomplete technology archive {file.name}")
    # The furniture of ship rooms has an archive of its own: only models, all of them wanted.
    manifest = json.loads((root / "packages/render/src/prefab-ship/cabin-kit.json").read_text())
    archive = (root / "assets/source/ship-kit/cabin-r001/cabin.kit.gz").read_bytes()
    if hashlib.sha256(archive).hexdigest() != manifest["sha256"]:
        raise ValueError("Ship furniture differs from its pinned archive")
    data, cursor = gzip.decompress(archive), 0
    for piece in manifest["pieces"]:
        stage(data[cursor:cursor + piece["bytes"]], piece["sha256"])
        cursor += piece["bytes"]
    if cursor != len(data):
        raise ValueError("Incomplete ship furniture")
    return files


def _copy_published(runtime: Path, public_assets: Path, app: str = "dashboard") -> dict[str, int]:
    return _sync_tree(public_assets, _collect_published_files(runtime, app=app))


def check_references(public_assets: Path) -> None:
    """Every `/assets/...` path a published manifest names must itself be published."""
    missing = set()
    for manifest in public_assets.rglob("*.json"):
        for match in ASSET_REFERENCE.finditer(manifest.read_text(errors="ignore")):
            target = public_assets / match.group(1)
            if not target.exists():
                missing.add(f"{manifest.relative_to(public_assets)} -> /assets/{match.group(1)}")
    if missing:
        raise RuntimeError("Published manifests reference unpublished assets:\n" + "\n".join(sorted(missing)))


PLANET_CATALOG = "packages/render/src/environment/reviewed-native-planet-catalog.json"


def _pack_planets() -> None:
    """Writes the packed planet kits that `.runtime/planet-packs` does not hold yet."""
    subprocess.run(["node", str(ROOT / "scripts/pack_planets.mjs")], check=True)


def _celestial_files(root: Path, name: str) -> dict[str, Path]:
    """Published files of one celestial folder: planets with their packed kits, not with the sources."""
    files = _collect_directory_files(root / "assets/reviewed-celestials" / name)
    catalog = root / PLANET_CATALOG
    if name != "reviewed-planets" or not catalog.is_file():
        return files
    _pack_planets()
    for planet in json.loads(catalog.read_text()):
        for kit in (planet, planet.get("weather")):
            if not kit:
                continue
            files.pop(f"{kit['revision']}/{kit['source']['file']}", None)
            files.pop(f"{kit['revision']}/provenance.json", None)
            packed = kit["kitURL"].removeprefix("/reviewed-planets/")
            files[packed] = ROOT / ".runtime/planet-packs" / packed
            # The game loads the WebP beside each PNG, see art_library/planet_pictures.py.
            for path in [name for name in files
                         if name.startswith(f"{kit['revision']}/") and name.endswith(".png")]:
                del files[path]
    return files


def prepare(app: str, root: Path = ROOT) -> None:
    if app not in PUBLIC_HELP:
        raise ValueError("Unknown app")
    public = root / "apps" / app / "public"
    public.mkdir(parents=True, exist_ok=True)
    # Remove generated legacy copies, never repository source documents.
    # Clear the previous build too, until the independent app build replaces it.
    for name in ("docs", "reference", "PIVOT.md"):
        _remove_path(public / name)
    dist = root / "apps" / app / "dist"
    for name in ("docs", "reference", "help", "PIVOT.md"):
        _remove_path(dist / name)
    # Sync published trees in place so an already running Vite dev server never
    # loses directory watches or serves HTML fallback while assets are refreshed.
    public_assets = public / "assets"
    desired = _collect_published_files(root / "assets/runtime", app=app, root=root)
    with tempfile.TemporaryDirectory() as scratch:
        desired.update(_fleet_assets(root, Path(scratch)))
        _sync_tree(public_assets, desired)
    check_references(public_assets)
    for name in ("reviewed-planets", "reviewed-stars", "map-snapshots"):
        _sync_tree(public / name, _celestial_files(root, name))
    help_desired: dict[str, Path] = {}
    for source, destination in PUBLIC_HELP[app].items():
        rel = Path(destination)
        if rel.parts and rel.parts[0] == "help":
            help_desired[Path(*rel.parts[1:]).as_posix()] = root / source
        else:
            _atomic_copy(root / source, public, public / destination)
    _sync_tree(public / "help", help_desired)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("app", choices=[*PUBLIC_HELP, "prefab-harness"])
    args = parser.parse_args()
    if args.app == "prefab-harness":
        _pack_planets()
        with tempfile.TemporaryDirectory() as scratch:
            _sync_tree(ROOT / ".runtime/prefab-harness", _fleet_assets(ROOT, Path(scratch)))
        raise SystemExit(0)
    if args.app == "dashboard":
        from prepare_ci_assets import prepare as prepare_native_inputs
        prepare_native_inputs()
    prepare(args.app)
    print("Prepared published runtime assets and allowlisted public help only.")
