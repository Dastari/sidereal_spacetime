"""Build the dashboard's metadata-only model catalogue. Pass --check to verify it."""

import argparse
from collections import Counter
import gzip
import hashlib
import json
import math
from pathlib import Path
import re
import struct
import subprocess
import sys
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from prepare_app import published_runtime_entries, _unpublished

RUNTIME = ROOT / "assets/runtime"
OUT = ROOT / "apps/dashboard/src/atlas/catalogue.json"
CREW = "crew/study-v2-r003"
FIELD = "crew/field-items-r001"
TEMPLATE = "ship-study/template-authored-r001"
COMPONENTS = "ship-components/r004"
LOCAL = "ship-components/r005"
COVERS = "ship-components/covers-r001"
# Engines and radiators as ships show them today (packages/render/src/prefab-ship/part-looks.ts).
LOOKS = "ship-components/look-r001"
OBJECTS = "ship-objects/r001"
FREIGHT = "ship-objects/freight-r003"
GRAMMAR = json.loads(
    (ROOT / "packages/content/src/construction-grammar.v1.json").read_text()
)
DECK = GRAMMAR["deck"]
HEADROOM = (DECK["wallTopTexels"] - DECK["floorTopTexels"]) / GRAMMAR["texelsPerMeter"]
# Ships/Catalogue/Grid, Walls and Doors: machines must clear half the centred wall on each side.
WALL_INSET = DECK["partitionTexels"] / (2 * GRAMMAR["texelsPerMeter"])
EPS = 1e-5  # Single-precision POSITION values in metres.


def published():
    """Mirror prepare_app without depending on a prior dashboard build."""
    files = set()
    for entry in published_runtime_entries("dashboard"):
        source = RUNTIME / entry
        if not source.exists():
            raise FileNotFoundError(source)
        for path in source.rglob("*.glb") if source.is_dir() else [source]:
            relative = path.relative_to(RUNTIME).as_posix()
            if path.suffix == ".glb" and not _unpublished(relative):
                files.add(relative)
    return files


def geometry(path, pin=None, *, freight_hash=None):
    with path.open("rb") as stream:
        magic, version, size, length, chunk = struct.unpack("<4sIII4s", stream.read(20))
        if (magic, version, size, chunk) != (b"glTF", 2, path.stat().st_size, b"JSON"):
            raise ValueError(f"Invalid GLB header: {path}")
        doc = json.loads(stream.read(length))
        if pin or freight_hash:
            if hashlib.sha256(path.read_bytes()).hexdigest() != (
                freight_hash or pin["sha256"]
            ):
                raise ValueError(f"Asset pin mismatch: {path}")
            length, chunk = struct.unpack("<I4s", stream.read(8))
            if chunk != b"BIN\0":
                raise ValueError(f"No geometry buffer: {path}")
            measured, contact = measure(
                doc, stream.read(length), bool(pin and pin.get("frame") == "face")
            )
            # Runtime manifests round bounds to four decimal places.
            if pin and any(
                abs(round(a, 4) - b) > EPS
                for actual, expected in zip(measured, pin["boundsM"])
                for a, b in zip(actual, expected)
            ):
                raise ValueError(f"Bounds differ from pin: {path}")
    triangles = 0
    for mesh in doc.get("meshes", []):
        for primitive in mesh["primitives"]:
            count = doc["accessors"][
                primitive.get("indices", primitive["attributes"]["POSITION"])
            ]["count"]
            mode = primitive.get("mode", 4)
            if mode == 4:
                triangles += count // 3
            elif mode in (5, 6):
                triangles += max(0, count - 2)
    stats = dict(
        triangles=triangles,
        materials=sorted(
            {
                mat.get("name", f"Material {i + 1}")
                for i, mat in enumerate(doc.get("materials", []))
            }
        ),
    )
    if pin or freight_hash:
        if pin and triangles != pin["triangles"]:
            raise ValueError(f"Triangle count differs from pin: {path}")
        stats["bounds"] = measured
        stats["contact"] = contact
    return stats


def measure(doc, binary, face):
    """Read actual, baked runtime vertices. Port empties carry no geometry."""
    lo, hi = [math.inf] * 3, [-math.inf] * 3
    contact = [0, 0]
    # These exporters bake every transform into one static mesh. Refuse to
    # silently mismeasure a future export with transforms or animated nodes.
    for node in doc["nodes"]:
        if ("mesh" in node or "children" in node) and (
            {"matrix", "translation", "rotation", "scale", "skin"} & node.keys()
        ):
            raise ValueError("Grid audit requires baked local-frame geometry")
    meshes = [n["mesh"] for n in doc["nodes"] if "mesh" in n]
    if meshes != [0] or len(doc["meshes"]) != 1:
        raise ValueError("Expected one static mesh for grid audit")
    for primitive in doc["meshes"][0]["primitives"]:
        a = doc["accessors"][primitive["attributes"]["POSITION"]]
        view = doc["bufferViews"][a["bufferView"]]
        if (a["componentType"], a["type"], view["buffer"]) != (
            5126,
            "VEC3",
            0,
        ) or "sparse" in a:
            raise ValueError("Unsupported position accessor")
        offset = view.get("byteOffset", 0) + a.get("byteOffset", 0)
        stride = view.get("byteStride", 12)
        for index in range(a["count"]):
            x, z, negative_y = struct.unpack_from(
                "<3f", binary, offset + stride * index
            )
            if abs(negative_y if face else z) <= EPS:
                contact[0] = max(contact[0], abs(x) * 2)
                contact[1] = max(contact[1], abs(z if face else negative_y) * 2)
            for axis, value in enumerate((x, -negative_y, z)):
                if not math.isfinite(value):
                    raise ValueError("Non-finite vertex")
                lo[axis] = min(lo[axis], value)
                hi[axis] = max(hi[axis], value)
    return (lo, hi), contact


def grid(mount, footprint, envelope, stats, *, inset=0):
    """Primary socket, not site-specific clearance against a particular ship."""
    width, depth = footprint
    low, high = envelope
    height = round(high[2] - low[2], 6)
    result = dict(width=width, depth=depth, height=height, mount=mount)
    bounds = stats.pop("bounds", None)
    if not bounds:
        return dict(result, fits=False, reason="No model to measure")
    lo, hi = bounds
    contact = stats.pop("contact")
    result["measured"] = [round(b - a, 6) for a, b in zip(lo, hi)]
    reasons = []
    if any(a < l - EPS or b > h + EPS for a, b, l, h in zip(lo, hi, low, high)):
        reasons.append("Model exceeds its mount envelope")
    if mount in ("interior", "edge"):
        if height > HEADROOM + EPS:
            reasons.append(
                f"Needs {height:g} m clearance, standard deck has {HEADROOM:g} m"
            )
        if mount == "interior":
            if abs(lo[2]) > EPS:
                reasons.append("Base is off the floor plane")
            if any(
                lo[i] < -size / 2 + inset - EPS or hi[i] > size / 2 - inset + EPS
                for i, size in enumerate(footprint)
            ):
                reasons.append(
                    f"Model enters the {inset:g} m wall margin"
                    if inset
                    else "Model extends beyond the floor allocation"
                )
        elif (
            lo[0] < -width / 2 - EPS or hi[0] > width / 2 + EPS or lo[1] < -depth - EPS
        ):
            reasons.append("Model extends beyond the edge allocation")
    # External models can extend past the socket. The catalog envelope
    # includes those overhangs. Check contact at the primary mounting plane.
    elif mount in ("face", "rear"):
        if abs(hi[1]) > EPS:
            reasons.append("Base is off the hull plane")
    elif mount in ("top", "bottom"):
        if abs(lo[2]) > EPS:
            reasons.append("Base is off the hardpoint plane")
    else:
        raise ValueError(f"Unhandled mount {mount}")
    if mount in ("face", "rear", "top", "bottom") and (
        contact[0] > width + EPS or contact[1] > depth + EPS
    ):
        reasons.append(
            f"Mount contact spans {contact[0]:g} × {contact[1]:g} m, beyond the socket"
        )
    result["fits"] = not reasons
    if reasons:
        result["reason"] = ". ".join(reasons)
    return result


# The file of a gun keeps its first name; players read these (#899).
FACTION = {"federation": "Orion Crest"}
SHOWN = {"Bastion": "Redan", "Vantage": "Coupure"}


def label(stem):
    words = re.sub(r"(?<!\d)\.|\.(?!\d)|[-_@#]", " ", stem).strip()
    return words.replace("  ", " ").capitalize()


def components(public):
    catalog = json.loads(
        (ROOT / "packages/content/src/ship-components.v1.json").read_text()
    )
    local = json.loads((RUNTIME / LOCAL / "manifest.json").read_text())
    pins = {m["id"]: m for m in local["components"]}
    published_pins = {
        m["id"]: m
        for m in json.loads((RUNTIME / COMPONENTS / "manifest.json").read_text())[
            "components"
        ]
    }
    rows = []
    for spec in catalog["components"]:
        if spec["kind"] in ("front-light", "spot-light", "outside-camera"):
            continue  # Listed with their own files, "Lamps outside".
        pin = None
        key = spec["id"]
        relative = f"{COMPONENTS}/{key}.glb"
        row = dict(
            id=key,
            name=spec["name"],
            group="Ship systems",
            category=label(spec["family"]),
            path=None,
            triangles=0,
            materials=[],
        )
        if relative in public:
            pin = published_pins[key]
            row.update(geometry(RUNTIME / relative, pin), path="/assets/" + relative)
        elif key in pins:
            pin = pins[key]
            path = RUNTIME / LOCAL / f"{key}.glb"
            row.update(
                geometry(path, pin),
                status="unpublished",
                file=path.name,
                sha256=pin["sha256"],
            )
        else:
            row["status"] = "planned"
        mount = spec["mount"]
        if pin and pin["frame"] != mount["frame"]:
            raise ValueError(f"Mount frame mismatch: {key}")
        if any(type(c) is not int or c < 1 for c in mount["cells"]):
            raise ValueError(f"Invalid socket footprint: {key}")
        footprint = [cells * GRAMMAR["cellMeters"] for cells in mount["cells"]]
        row["grid"] = grid(
            mount["sockets"][0], footprint, mount["envelopeM"], row, inset=WALL_INSET
        )
        rows.append(row)
    return rows


def classify(path, crew):
    family, revision = path.parts[:2]
    stem = path.stem
    kind = stem.split(".")[0]
    name = label(stem)
    parent = path.parent.name
    if family == "crew":
        if revision == CREW.split("/")[1]:
            if parent == "items":
                item = crew["items"]["item." + stem]
                category = {
                    "tool": "Tools",
                    "device": "Handheld devices",
                    "worn": "Packs",
                    "carry": "Supplies",
                    "melee": "Hand equipment",
                    "throw": "Deployables",
                }.get(item["class"], "Firearms")
                return "Equipment", category, item["label"]
            if parent == revision:
                return "Crew", "Character rigs", "Orion crew body"
            category = {
                "hair": "Hair",
                "groom": "Hairstyles",
                "headwear": "Headwear",
                "outfits": "Clothing",
                "armor": "Armor",
            }[parent]
            key, _, fit = stem.partition("@")
            title = crew["parts"].get(key, {}).get("label", label(key))
            variant = label(fit.removeprefix("all").lstrip("#"))
            if kind == "facial":
                category = "Facial hair"
            return "Crew", category, title + (" · " + variant if variant else "")
        if revision in ("military-guns-r001", "military-guns-r002", "first-guns-r001"):
            return "Equipment", "Firearms", name
        if revision == "gun-looks-r001":
            gun, mark = name.rsplit(" mk", 1)
            return "Equipment", "Firearms", f"{gun} · Mk {mark}"
        if revision == "gun-lamp-r001":
            return "Equipment", "Firearms", "Clip-on gun lamp"
        if revision == "displays":
            return "Interiors", "Racks and stands", name
        if revision == "legendary-guns-r001":
            if stem == "legend_pl4_breakwater":
                return "Equipment", "Firearms", "PL-4 Breakwater"
            if not any(c.isdigit() for c in stem):
                return "Equipment", "Firearms", stem.removeprefix("legend_").replace("_", " ").title().replace("Keepers Lamp", "Keeper’s Lamp")
            code, title = stem.split("_")[1:]
            return "Equipment", "Firearms", f"{code.upper()} {title.title()}"
        if revision == "faction-uniques-r001":
            _, faction, chassis = stem.split("_")
            house = {**FACTION, "industrial": "Windarra Industrial", "aegis": "Kossol Naval", "helix": "Astrarium Research", "corsair": "Scroby Salvage", "verdant": "Dufflin Logistics", "umbra": "Almonde Syndicate", "security": "Common Watch", "covert": "", "aurelian": "Hamal Synod", "crystalline": "Vitreous Nonet"}
            return "Equipment", "Firearms", f"{house.get(faction, faction.title())} {chassis.title()}".strip()  # players only hear rumours of the covert faction
        if revision == FIELD.split("/")[1]:
            return "Equipment", "Field equipment", name
        if revision == "items":
            return "Equipment", "Effects" if parent == "fx" else "Field equipment", name
        category = {
            "components": "Character components",
            "armor-v1": "Armor modules",
            "heads": "Heads and accessories",
            "refit-r002": "Refit clothing",
            "packs-r001": "Armor",
            "visors-r001": "Headwear",
            "medical-r001": "Medic clothing",
            "medical-r002": "Medic clothing",
            "voxel": "Character rigs",
        }.get(revision)
        # No catch-all: 93 guns and six racks once went to "Character rigs" unseen.
        if not category:
            raise ValueError(f"Unclassified asset {path}")
        return "Crew", category, name
    if family == "ship-study":
        if revision == "template-authored-r001":
            category = {
                "wall": "Wall panels",
                "roof": "Roof tiles",
                "floor": "Floor tiles",
                "hull": "Hull plating",
            }.get(kind, "Frames and beams")
            return "Structure", category, name
        if parent in {
            "bridge",
            "quarters",
            "workrooms",
            "lounge",
            "wallpanel",
            "walls",
            "wallbay",
            "halfwall",
            "post",
            "doorbeam",
            "threshold",
            "floor",
        }:
            return (
                "Interiors",
                {
                    "wallpanel": "Wall decorations",
                    "wallbay": "Wall bays",
                    "walls": "Bulkheads",
                    "halfwall": "Half walls",
                    "doorbeam": "Door frames",
                    "workrooms": "Workstations",
                }.get(parent, label(parent)),
                name,
            )
        return (
            "Structure",
            "Wayfarer dorsal" if "dorsal" in revision else "Wayfarer hull",
            name,
        )
    if family == "ship-objects":
        return (
            "Interiors",
            "Storage" if kind == "cargo" else "Furniture",
            label(stem.removeprefix("shipyard.equipment.")),
        )
    if path.is_relative_to(COVERS):
        # Named after the part that the cover goes over.
        return "Ship systems", "Covers", name
    if path.is_relative_to(LOOKS):
        return "Ship systems", "Engines and radiators of today", label(stem.split(".", 1)[1])
    if family == "ship-logic":
        return "Interiors", "Wall controls", name
    if family in {"planets", "voxels"}:
        return (
            "Environment",
            (
                "Asteroids"
                if family == "voxels"
                else label(revision.split("-")[0]) + " terrain"
            ),
            name,
        )
    if family == "equipment":
        return "Equipment", "Equipment models", name
    if family == "jump-drive":
        return "Ship systems", "Quantum fuel tanks" if kind == "quantum-tank" else "Jump drives", name
    if family in ("ship-lamps", "ship-cameras"):
        part, size = path.name.split(".")[:2]
        whole = ", put together" if path.name.endswith(".whole.glb") else ""
        return "Ship systems", "Lamps outside" if family == "ship-lamps" else "Cameras outside", f"{label(part)} {size.upper()}{whole}"
    if family == "mining":
        # Ore that a mining laser cuts off, and the crate that some rocks hide.
        return "Environment", "Asteroids", name
    if family == "gun-kit":
        # Guns and mounts of ships and stations.
        return "Equipment", "Gun mounts" if kind == "mount" else "Mounted guns", name
    if family == "ship-kit":
        category = {
            "hull": "Hull profiles",
            "canopy": "Canopies",
            "face": "Facades",
            "cas": "Cassettes",
            "int": "Partitions",
            "roof": "Roof panels",
            "deco": "Wall decorations",
            "win": "Windows",
        }.get(kind, "Structural fittings")
        return "Interiors" if kind in ("deco", "int") else "Structure", category, name
    if family in {"construction", "assembly"}:
        variant = re.match(r"(join|span|corner)-([\da-f]{12})-q([1-4])$", stem)
        if variant:
            piece, key, turn = variant.groups()
            title = {
                "join": "Perimeter joins",
                "span": "Wall spans",
                "corner": "Corner joins",
            }[piece]
            return "Structure", title, f"{label(piece)} {key[:6].upper()} · {turn}"
        title = label(re.sub(r"-r\d+.*", "", revision))
        if "inset250" in revision:
            title = label(re.sub(r"-r\d+.*", "", parent))
        return (
            "Structure",
            "Construction · " + title,
            title + " kit" if name == "Kit" else name,
        )
    if family in {"ship-access", "wayfarer-access", "hull-access"}:
        return "Structure", label(family), name
    if family == "factory" and revision == "conveyor":
        # Each file holds a whole set: all belt pieces, or half of the goods.
        title = "Belt pieces" if stem == "pieces" else name.replace("Stock", "Belt goods")
        return "Interiors", "Conveyors", title
    if family == "factory" and revision == "technology":
        machine, level, size = stem.rsplit(".", 2)
        return "Interiors", "Factory machines", f"{label(machine)} · {size.upper()} · Technology {int(level[1:])}"
    if family == "factory" and revision == "industry":
        theme, size = stem.rsplit("-", 1)
        machine = {
            "fabricator_sm": "Small fabricator",
            "fabricator_md": "Medium fabricator",
            "fabricator_lg": "Large fabricator",
        }.get(parent, label(parent))
        size = {"sm": "Small", "md": "Medium", "lg": "Large", "xl": "Extra large"}[size]
        return "Interiors", "Factory machines", f"{machine} · {size} · {FACTION.get(theme, label(theme))}"
    raise ValueError(f"Unclassified asset {path}")


def nodes_of(path):
    with path.open("rb") as stream:
        length = struct.unpack("<12xI4x", stream.read(20))[0]
        return json.loads(stream.read(length))


def triangles_of(doc, mesh):
    return sum(doc["accessors"][p["indices"]]["count"] // 3 for p in doc["meshes"][mesh]["primitives"])


def pieces_in_files(public):
    """One row for each model of a file that holds several: the drones and the pieces of stations. The library
    takes the near version out (packages/render/src/atlas-pieces.ts). The goods in station/armoury-r001 are copies."""
    rows = []
    for relative in sorted(p for p in public if p.startswith("station/") and not p.startswith("station/armoury-")):
        file = Path(relative)
        doc = nodes_of(RUNTIME / relative)
        row = dict(path="/assets/" + relative, materials=[])
        if file.parent.name.startswith("drones-"):
            near = [n["mesh"] for n in doc["nodes"] if "mesh" in n and not n["name"].endswith("1")]
            rows.append(dict(row, id=relative[:-4], name=label(file.stem) + " drone", group="Equipment", category="Guard drones",
                             triangles=sum(triangles_of(doc, m) for m in near), piece=dict(set="drone", id=file.stem)))
            continue
        found = {}
        for node in doc["nodes"]:
            match = re.match(r"(.+)\.lod0(\.|$)", node["name"])
            if match:
                found[match[1]] = found.get(match[1], 0) + triangles_of(doc, node["mesh"])
        if file.parent.name == "technology-r001":
            # One item, assembled at the pivots. Its joints and the bare plinths
            # that accept the exchangers are not standalone catalogue models.
            if file.stem == "plinths":
                continue
            kind, level = file.stem.rsplit(".", 1)
            name = {"board.main": "Main switchboard", "crane.jib": "Jib crane", "hoist.9": "Reactor hoist",
                    "crane.trolley": "Bridge trolley and grab", "exchanger": "Heat exchanger"}[kind]
            rows.append(dict(row, id=relative[:-4], name=f"{name} · Technology {int(level[1:])}",
                             group="Interiors", category="Station plant", icon="/assets/" + relative[:-4] + ".png",
                             triangles=sum(n for k, n in found.items() if not k.endswith(".burnt")),
                             piece=dict(set="station", id=file.stem)))
            continue
        furniture = file.parent.name.startswith("furnish-")
        for key, count in sorted(found.items()):
            rows.append(dict(row, id=f"{relative[:-4]}/{key}", name=label(key), group="Interiors" if furniture else "Structure",
                             category="Station " + file.stem, triangles=count, piece=dict(set="station", id=key)))
    return rows


def technology_weapons():
    """Near versions. Like packed clothing, these are expanded only in app preparation."""
    for file in sorted((ROOT / "packages/content/src/hand-technology").glob("*.json")):
        family = json.loads(file.read_text())
        title = {"rifle": "Ballistic rifle", "beam-rifle": "Laser rifle", "rail-rifle": "Plasma rifle", "revet-ballistic": "Revet rifle", "smg": "Submachine gun"}.get(file.stem, label(file.stem))
        for piece in family["pieces"]:
            if "icon" not in piece:
                continue
            path = "crew/first-guns-r001/items/tech/" + piece["file"]
            icon = "crew/first-guns-r001/icons/tech/" + piece["icon"]
            if not (RUNTIME / icon).is_file():
                raise FileNotFoundError(icon)
            level = Path(path).stem[-1]
            yield dict(id=path[:-4], name=f"{title}, technology {level}", group="Equipment",
                       category="Field equipment" if file.stem in ("baton","mining-drill","utility-cutter","repair-tool","medgun","stun-gun","grapple","multi-tool","welder","scanner","sample-scanner") else "Firearms", path="/assets/" + path, icon="/assets/" + icon,
                       triangles=piece["triangles"], materials=[])


def packed_clothing():
    """Clothing and armour made after the crew study: one row for each part, in one fit."""
    parts = json.loads(subprocess.check_output([ROOT / "node_modules/.bin/tsx", "-e", """
        import { ARSENAL_CATALOGUES } from './packages/content/src/crew-arsenal';
        import { flightlineUrl } from './packages/content/src/crew-study';
        console.log(JSON.stringify(ARSENAL_CATALOGUES.flatMap((c) => Object.entries(c.parts).flatMap(([id, part]) => {
          const { file } = part.files.all ?? part.files.wide ?? part.files.narrow;
          // Issued pieces are the released ones in the colours of a faction.
          return part.modelOf ? [] : [{ id, path: flightlineUrl(file), slot: part.slot,
            name: part.label }];
        }))));"""], cwd=ROOT))
    slots = {"back": "Packs", "helmet": "Headwear", "neck": "Neckwear", "visor": "Headwear"}
    rows = []
    for part in parts:
        relative = part["path"].removeprefix("/assets/")
        data = gzip.decompress((RUNTIME / relative).read_bytes())
        doc = json.loads(data[20:20 + struct.unpack("<I", data[12:16])[0]])
        armour = part["id"].startswith("armor.")
        rows.append(dict(id="crew/arsenal/" + part["id"], name=part["name"], group="Crew",
                         category=slots.get(part["slot"], "Armor" if armour else "Clothing"), path=part["path"],
                         triangles=sum(triangles_of(doc, n["mesh"]) for n in doc["nodes"] if "mesh" in n),
                         materials=[], piece=dict(set="worn", id=part["id"])))
    return rows


def replaced(path):
    """Item models that stay as files but are no longer drawn in the game."""
    file = Path(path)
    # The armed clips there are motion, not a model. The effects (fx/) are drawn.
    if file.parent.as_posix() == "crew/items/r001":
        return True
    # The field items took the place of some items of the body study.
    return (
        file.parent.as_posix() == CREW + "/items"
        and (RUNTIME / FIELD / "field" / file.name).is_file()
    )


def include(path):
    if path.startswith("factory/technology/") and path.endswith("-far.glb"):
        return False
    if path.startswith((COVERS + "/", LOOKS + "/")):
        return True
    # Use the active heads, newest body study and full-detail visual meshes.
    if path.startswith(
        (
            "ship-components/",
            "crew/study-v2-r001/",
            "crew/heads/refinement-",
            "construction/boundary-r001/",
            # Rows of their own, one for each piece (`pieces_in_files`).
            "station/",
            # The near and the far version stand in one file, at one place.
            "machine-kit/",
        )
    ):
        return False
    if re.search(
        r"\.lod\d+\.glb$|_far\.glb$|/anim/|/armed-actions\.glb$|/equipment-review\.glb$",
        path,
    ):
        return False
    if replaced(path):
        return False
    # The dorsal study repeats some of the complete ship's original GLBs.
    if path.startswith("ship-study/wayfarer-dorsal-"):
        original = RUNTIME / path.replace("wayfarer-dorsal-", "wayfarer-authored-")
        if (
            original.is_file()
            and original.read_bytes() == (RUNTIME / path).read_bytes()
        ):
            return False
    return True


def icon_path(path, crew):
    if path.parent.as_posix() == FREIGHT or path.parts[:2] == ("factory", "technology"):
        return path.with_suffix(".png").as_posix()
    if path.parts[0] == "equipment":
        return f"equipment/icons/{path.stem}.png"
    if path.parent.as_posix() == CREW + "/items":
        icon = f"{FIELD}/icons/{path.stem}.png"
        if (RUNTIME / icon).is_file():
            return icon
    if path.parent.as_posix() in ("crew/military-guns-r001/items", "crew/military-guns-r002/items", "crew/legendary-guns-r001/items", "crew/faction-uniques-r001/items"):
        return f"{path.parent.parent.as_posix()}/icons/{path.stem.replace('_', '-')}.png"
    if path.parent.as_posix() == "crew/gun-looks-r001/items":
        return f"crew/gun-looks-r001/icons/{path.stem.replace('_', '-')}.webp"
    if path.parent.as_posix() == FIELD + "/field":
        return f"{FIELD}/icons/{path.stem}.png"


def build():
    public = published()
    # Read the same authored dimensions as the game. GLB bounds are audited
    # independently so an oversized export cannot enlarge its own socket.
    freight = json.loads(
        subprocess.check_output(
            [
                "node",
                "--input-type=module",
                "-e",
                "import { CARGO_CONTAINER_SPECS } from './packages/content/src/cargo-containers.ts';"
                "console.log(JSON.stringify(CARGO_CONTAINER_SPECS))",
            ],
            cwd=ROOT,
        )
    )
    hashes = json.loads((ROOT / "packages/render/src/freight-hashes.json").read_text())
    # The box that a ship part comes in stands on the grid as well.
    assert {k for k, v in freight.items() if v["stackable"]} | {"ship-part-box"} == set(hashes)
    assert all(f"{FREIGHT}/{k}.glb" in public for k in hashes)
    crew = json.loads((RUNTIME / CREW / "crew-manifest.json").read_text())
    pieces = json.loads((RUNTIME / TEMPLATE / "manifest.json").read_text())["pieces"]
    kit = {f"{TEMPLATE}/{piece['file']}": piece["id"] for piece in pieces}
    rows = components(public)
    sockets = {
        key: size
        for room in GRAMMAR["roomTypes"].values()
        for key, *size in room["sockets"]
    }
    objects = {
        item["designId"]: item
        for item in json.loads((RUNTIME / OBJECTS / "manifest.json").read_text())[
            "objects"
        ]
    }
    for relative in sorted(filter(include, public)):
        path = Path(relative)
        pin = objects[path.stem] if relative.startswith(OBJECTS + "/") else None
        cargo = freight[path.stem] if path.parent.as_posix() == FREIGHT else None
        stats = geometry(
            RUNTIME / path, pin, freight_hash=hashes[path.stem] if cargo else None
        )
        if cargo:
            w, d, h = (
                cargo["footprintCellsX"],
                cargo["footprintCellsY"],
                cargo["heightM"],
            )
            envelope = [[-w / 2, -d / 2, 0], [w / 2, d / 2, h]]
            stats["grid"] = grid("interior", [w, d], envelope, stats)
            stats["grid"]["mount"] = "floor"
        elif pin:
            size = sockets[path.stem]
            if size != pin["sizeTexels"]:
                raise ValueError(f"Room socket mismatch: {path.stem}")
            w, d, h = [axis / GRAMMAR["texelsPerMeter"] for axis in size]
            envelope = [[-w / 2, -d / 2, 0], [w / 2, d / 2, h]]
            stats["grid"] = grid("interior", [w, d], envelope, stats)
        if not stats["triangles"]:
            continue
        if cargo:
            group = "Interiors"
            category = (
                "Sealed tanks"
                if cargo["freightKind"] == "sealed-fluid"
                else "Dry freight"
            )
            name = cargo["displayName"]
        else:
            group, category, name = classify(path, crew)
            if category == "Firearms":
                name = " ".join(SHOWN.get(word, word) for word in name.split(" "))
        row = dict(
            id=kit.get(relative, relative[:-4]),
            name=name,
            group=group,
            category=category,
            path="/assets/" + relative,
            **stats,
        )
        if relative in kit:
            row["kitId"] = kit[relative]
        icon = icon_path(path, crew)
        if icon and (RUNTIME / icon).is_file() and not _unpublished(icon):
            row["icon"] = "/assets/" + icon
        rows.append(row)
    paths = {row["path"] for row in rows if row["path"]}
    rows += pieces_in_files(public) + packed_clothing() + list(technology_weapons())
    assert len({row["id"] for row in rows}) == len(rows)
    assert all(p.removeprefix("/assets/") in public for p in paths)
    required = {
        p
        for p in public
        if p.startswith(
            (COMPONENTS, "ship-objects/", TEMPLATE, CREW + "/parts/", CREW + "/items/")
        )
        and ".lod" not in p
        and not replaced(p)
    }
    assert not required.difference(p.removeprefix("/assets/") for p in paths)
    assert {r["kitId"] for r in rows if "kitId" in r} == set(kit.values())
    return rows


REQUIREMENTS = OUT.with_name("requirements.json")
WIKI = "Ships/Catalogue/"


def read_catalogue(page):
    request = Request(
        "http://127.0.0.1:3312/mcp",
        data=json.dumps(
            {
                "jsonrpc": "2.0",
                "method": "tools/call",
                "id": 1,
                "params": {"name": "read_page", "arguments": {"name": WIKI + page}},
            }
        ).encode(),
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        },
    )
    with urlopen(request, timeout=15) as response:
        result = json.load(response)["result"]
    return json.loads(result["content"][0]["text"])["content"]


def existing_ids(rows):
    pins = json.loads(
        (ROOT / "packages/render/src/prefab-ship/orbital-kit.json").read_text()
    )
    ids = {r["id"] for r in rows} | {piece["id"] for piece in pins["pieces"]}
    for family in (ROOT / "packages/content/src/technology-art").glob("*.json"):
        ids.update(piece["id"] for piece in json.loads(family.read_text())["pieces"])
    # The proposal calls a 0.5 m cube a half crate. The game calls it a
    # quarter crate by floor area. Keep taller pallet designs as proposals.
    aliases = {
        "cargo-crate-quarter": "grid.half-crate",
        "cargo-crate-small": "grid.standard-crate",
        "cargo-crate-medium": "grid.double-crate",
        "cargo-tank-small": "grid.fluid-crate",
    }
    return ids | {alias for key, alias in aliases.items() if f"{FREIGHT}/{key}" in ids}


def requirements(rows):
    """Only named catalogue gaps. Room stamps are assemblies, not new single meshes."""
    existing = existing_ids(rows)
    planned = []

    def add(page, key, title, group, category, **metadata):
        if key not in existing:
            planned.append(
                dict(
                    id=key,
                    name=title,
                    group=group,
                    category=category,
                    path=None,
                    triangles=0,
                    materials=[],
                    status="planned",
                    wiki=WIKI + page,
                    **metadata,
                )
            )

    for page, expected in (("Machines", 67), ("Mounts and Doors", 109), ("Rooms", 53)):
        keys = set()
        section = ""
        for line in read_catalogue(page).splitlines():
            if line.startswith("## "):
                section = line[3:]
            match = re.match(r"^\| (.+?) `([a-z0-9.-]+)` \|", line)
            if not match:
                continue
            title, key = match.groups()
            keys.add(key)
            if page == "Rooms":
                add(page, key, title, "Interiors", "Room stamps · " + section)
            else:
                add(page, key, title, "Ship systems", section)
        if len(keys) != expected:
            raise ValueError(f"Review changed {page} catalogue ({len(keys)} IDs)")

    # Only the fixtures explicitly identified as missing, not every stand-in.
    page = "Room Layouts"
    for line in read_catalogue(page).splitlines():
        if line.startswith("|") and "**new model needed**" in line:
            title = line.split("|")[1].strip()
            add(
                page,
                "fixture." + title.lower().replace(" ", "-"),
                title,
                "Interiors",
                "Room fixtures",
            )

    page = "Cargo"
    cargo = read_catalogue(page)
    for line in cargo.split("## Containers")[1].split("## Stacking")[0].splitlines():
        if line.startswith("| ") and "×" in line:
            title, size = (s.strip() for s in line.split("|")[1:3])
            w, d, h = (float(dimension) for dimension in size.split("×"))
            add(
                page,
                "grid." + title.lower().replace(" ", "-"),
                f"{title} · {size} m",
                "Interiors",
                "Grid cargo",
                grid=dict(
                    width=w,
                    depth=d,
                    height=h,
                    mount="cargo",
                    fits=False,
                    reason="No model to measure",
                ),
            )
    for mark in re.findall(r"^\| Mark (\d+) \|", cargo, re.MULTILINE):
        add(
            page,
            "personal-tractor." + mark,
            "Personal tractor beam Mk " + mark,
            "Equipment",
            "Cargo tools",
        )

    # The reference comparison mixes individual assets, missing screen programmes,
    # scenery already in the game and alternative finishes. Keep discrete models only.
    page = "Fixtures, Motion and Art Rules"
    reference = (
        read_catalogue(page)
        .split("## The reference sheet against the catalogue")[1]
        .lower()
    )
    for group, category, names in (
        ("Interiors", "Crew facilities", ("Food dispenser", "Vending machine")),
        ("Interiors", "Lighting and decor", ("Warning light", "Hologram projector")),
        ("Structure", "Doors", ("Blast door",)),
        (
            "Structure",
            "Wall fittings",
            ("Large window", "Reinforced wall", "Utility wall", "Piped wall"),
        ),
        ("Ship systems", "Sensors", ("Sensor dome", "Directional antenna")),
        ("Ship systems", "Utility", ("Cloaking unit", "EMP emitter")),
    ):
        for title in names:
            if title.lower().split()[0] not in reference:
                raise ValueError(f"Reconcile wiki reference for {title}")
            add(
                page,
                "reference." + title.lower().replace(" ", "-"),
                title,
                group,
                category,
            )
    return planned


def verify_requirements(rows, planned):
    keys = {r["id"] for r in planned}
    assert len(keys) == len(planned) and keys.isdisjoint(existing_ids(rows))
    groups = {r["group"] for r in rows}
    assert all(
        r["status"] == "planned"
        and r["path"] is None
        and r["triangles"] == 0
        and r["materials"] == []
        and r["wiki"].startswith(WIKI)
        and r["group"] in groups
        and r["name"]
        and r["category"]
        for r in planned
    )
    counts = Counter(r["wiki"] for r in planned)
    assert counts[WIKI + "Machines"] + counts[WIKI + "Mounts and Doors"] == 44
    assert counts[WIKI + "Rooms"] == 53 and counts[WIKI + "Room Layouts"] == 18


def save(path, rows, check):
    text = subprocess.run(
        [ROOT / "node_modules/.bin/prettier", "--stdin-filepath", path],
        input=json.dumps(rows, ensure_ascii=False, indent=2),
        text=True,
        check=True,
        capture_output=True,
        cwd=ROOT,
    ).stdout
    if check:
        if path.read_text() != text:
            sys.exit(
                f"Stale {path.name}. Run python3 scripts/art_library/orbital_catalogue.py --wiki"
            )
    else:
        path.parent.mkdir(exist_ok=True)
        path.write_text(text)
    print(path.name, len(rows), Counter(row["group"] for row in rows))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    parser.add_argument(
        "--wiki",
        action="store_true",
        help="Refresh planned entries through Sidereal wiki MCP",
    )
    args = parser.parse_args()
    rows = build()
    if args.check or args.wiki:
        planned = (
            requirements(rows) if args.wiki else json.loads(REQUIREMENTS.read_text())
        )
        verify_requirements(rows, planned)
        save(REQUIREMENTS, planned, args.check)
    save(OUT, rows, args.check)
