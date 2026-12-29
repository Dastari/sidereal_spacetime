"""Bake the inventory picture of every item model from the model file itself.

python3 scripts/build_item_icons.py [KEY ...]     needs numpy and Pillow; no Blender

Each picture is pinned to the checksum of the GLB it shows (packages/content/src/item-icons.catalog.json), so a test
fails when a model changes and its picture does not. Run scripts/build_inventory_icon_bounds.py afterwards.
"""
from concurrent.futures import ProcessPoolExecutor
import gzip
import hashlib
import json
import math
from pathlib import Path
import re
import struct
import subprocess
import sys

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "packages/content/src/item-icons.catalog.json"
OUT = ROOT / "assets/runtime/crew/field-items-r001/icons"
CELL_PX = 96
SAMPLES = 3
# Degrees to turn a model so that its best side shows; hand items show their left side.
TURN = {"part_titanium_sponge": 38, "part_charged_crystal": -30, "part_greens": -25, "part_silicon_wafer": -20, "part_logic_board": -35, "part_optics": -35, "part_nozzle": -35, "part_servo": -35, "part_barrel": 40, "part_cartridge": -20, "part_enriched_uranium": -30, "part_armor_liner": -35, "scanner": 118, "repair_box": 62, "ammo_box": 62, "ship_pd": 62, "ship_flak": 62, "ship_cannon": 62, "ship_rail": 62, "ship_missile": 62, "ship_torpedo": 62, "data_pad": -90, "drone": 62, "builder_drone": 40, "cargo_box": 62, "shield_pack": -30, "field_pack": -66, "part_flight_controller": 150, "part_patch_kit": -30, "part_weld_head": -20, "part_iron_ingot": -40, "part_nickel_ingot": -40, "part_copper_cathode": -40, "part_glass": -40, "part_polymer_resin": -85, "part_metal_frame": -35, "part_wire": -30, "part_hull_paint": 60, "part_plastics_feedstock": -85, "part_pressure_vessel": -85, "part_quantum_canister": -72, "part_carbon_powder": -20, "part_reinforced_polymer": -30, "part_phase_quartz": 30, "part_titanium_ore": -45, "bilgefire": -94, "food_noodle_bowl": -94, "food_dumplings": -88, "food_bean_stew": -94, "food_garden_wrap": -92, "food_ration_bar": -78, "drink_coffee": -98, "drink_tea": -94, "drink_water": -98, "drink_citrus_fizz": -98, "drink_ring_tonic": -94, "part_coil": -20, "part_heat_exchanger": 140}
TURN.update(fire_extinguisher=120, bypass_tool=-86, precision_bypass=-82, key_card=-92, card_copier=-79, lock_module=-73)
# Flat things are looked at from higher up than the usual 14 degrees, or only their edge would show.
TILT = {"part_greens": 40, "part_distilled_water": 20, "part_med_gel": 20, "part_liquid_oxygen": 20, "part_liquid_hydrogen": 20, "part_silicon_wafer": 48, "part_logic_board": 42, "part_optics": 34, "part_nozzle": 20, "part_servo": 28, "part_barrel": 18, "part_cartridge": 24, "part_uraninite": 24, "part_enriched_uranium": 24, "part_armor_liner": 40, "part_raw_scrap": 28, "builder_drone": 30, "part_drone_frame": 42, "part_flight_controller": 40, "part_alloy_sheet": 32, "part_pressure_seal": 42, "part_patch_kit": 42, "part_weld_head": 24, "part_battery_cell": 20, "part_microdrive": 20, "part_iron_ingot": 34, "part_iron_ore": 24, "part_nickel_ingot": 34, "part_copper_cathode": 34, "part_copper_ore": 24, "part_nickel_ore": 24, "part_titanium_ore": 22, "part_glass": 34, "part_polymer_resin": 20, "part_metal_frame": 38, "part_wire": 30, "part_hull_paint": 34, "part_silica": 20, "part_carbonaceous_rock": 28, "part_plastics_feedstock": 20, "part_carbon_powder": 38, "part_reinforced_polymer": 34, "part_water_ice": 20, "part_phase_quartz": 20, "part_phase_quartz_lattice": 40, "part_pressure_vessel": 20, "part_quantum_canister": 22, "bilgefire": 28, "food_noodle_bowl": 34, "food_dumplings": 36, "food_bean_stew": 34, "food_garden_wrap": 30, "food_ration_bar": 52, "drink_coffee": 26, "drink_tea": 26, "drink_water": 20, "drink_citrus_fizz": 26, "drink_ring_tonic": 28, "part_coil": 40, "part_heat_exchanger": 28}
TURN["station_core"], TILT["station_core"] = 102, 29
# Clear parts are left out of a picture, except where they hold the model together: the neck of a bottle.
CLEAR = {"bilgefire"}
# Held upright in the fist, but longer than they are tall in the bag: laid down with the top forward.
LAID = {"fire_extinguisher", "part_barrel", "baton", "flashlight", "wrench", "utility_cutter", "legend_cb1_shearline"}
# The game draws the ball in a jump drive, which swallows all light (packages/render/src/jump-drive).
BALL = {"name": "ball", "pbrMetallicRoughness": {"baseColorFactor": [0, 0, 0, 1]}}
TYPES = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTHS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}
# Fittings that the wearer's colours never reach (packages/render/src/crew/crew-flightline.ts).
FITTINGS = {"graphite": "#212038", "steel": "#8887a5", "ivory": "#edeaf9", "brass": "#ffc359", "signal": "#48cafa", "reflection": "#709be9"}
SLOT = {"primary": "suit_primary", "secondary": "suit_secondary", "emit_a": "emit"}


def wanted():
    """Every model that some item takes its picture from, with its colours and bag cells."""
    return json.loads(subprocess.check_output([ROOT / "node_modules/.bin/tsx", "-e", """
        import {INVENTORY_DEFINITIONS} from './packages/content/src/inventory';
        import {itemModel, wornModel} from './packages/content/src/item-models';
        import {gunItem} from './packages/content/src/gun-items';
        import {shipPart} from './packages/content/src/ship-part-items';
        import {shipCoverItem} from './packages/content/src/ship-covers';
        import {CREW_ITEMS} from './packages/content/src/crew-items';
        import {FIELD_ITEMS, crewStudyUrl} from './packages/content/src/crew-study';
        import {wornItemPalette} from './packages/render/src/crew/worn-item-view';
        import {handheldPalette} from './packages/render/src/equipment/handheld-style';
        const out = {};
        for (const d of INVENTORY_DEFINITIONS) {
          const m = itemModel(d);
          // Guns: build_gun_icons.py. Ship parts travel in the crate, but the picture is not theirs.
          if (!m || out[m.key] || gunItem(d.id) || shipPart(d.id) || shipCoverItem(d.id)) continue;
          const item = CREW_ITEMS.find(i => i.id === d.crewItemId);
          const cells = item ? item.grid : d;
          const worn = !m.item && wornModel(d);
          const palette = worn ? wornItemPalette(d, worn) : item && handheldPalette(item);
          out[m.key] = {url: m.near, palette: palette ?? {}, cells: [cells.width, cells.height], ...(worn && {suit: palette.suit_primary})};
        }
        // Goods whose model came before their item (#1045).
        for (const [key, {files}] of Object.entries(FIELD_ITEMS.items))
          if (key.startsWith('item.part_')) out[key] ??= {url: crewStudyUrl(files.lod0.file), palette: {}, cells: [1, 1]};
        console.log(JSON.stringify(out));"""], cwd=ROOT))


def triangles(path):
    raw = path.read_bytes()
    if raw[:2] == b"\x1f\x8b":  # The parts that are worn ship compressed.
        raw = gzip.decompress(raw)
    n = struct.unpack("<I", raw[12:16])[0]
    g, data = json.loads(raw[20:20 + n]), raw[28 + n:]

    def read(i):
        a = g["accessors"][i]
        v = g["bufferViews"][a["bufferView"]]
        c, t = WIDTHS[a["type"]], np.dtype(TYPES[a["componentType"]])
        at, stride = v.get("byteOffset", 0) + a.get("byteOffset", 0), v.get("byteStride", 0) or t.itemsize * c
        rows = np.ndarray((a["count"], c), t, data, at, (stride, t.itemsize))
        return rows / np.iinfo(t).max if a.get("normalized") and t != np.float32 else rows

    out, posed = [], {}
    # A folding stock is folded in the file and open in the hand; the ball of a jump drive appears when it runs.
    for clip in g.get("animations", []):
        for channel in clip["channels"]:
            i, how = channel["target"]["node"], channel["target"]["path"]
            if (clip["name"], g["nodes"][i]["name"]) in (("deploy", "part.stock"), ("idle", "ball")):
                posed[i] = posed.get(i, {}) | {how: read(clip["samplers"][channel["sampler"]]["output"])[-1].tolist()}

    def walk(i, parent):
        node = g["nodes"][i] | posed.get(i, {})
        x, y, z, w = node.get("rotation", [0, 0, 0, 1])
        m = np.eye(4)
        m[:3, :3] = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]) * np.array(node.get("scale", [1, 1, 1]))
        m[:3, 3] = node.get("translation", [0, 0, 0])
        m = parent @ m
        # The dents of an extinguisher show only on a broken one.
        for p in g["meshes"][node["mesh"]]["primitives"] if "mesh" in node and node["name"] != "part.damage" else []:
            at = p["attributes"]
            pos, nor = read(at["POSITION"]) @ m[:3, :3].T + m[:3, 3], read(at["NORMAL"]) @ m[:3, :3].T
            shade = read(at["COLOR_0"])[:, :3] if "COLOR_0" in at else np.ones((len(pos), 3))
            tri = read(p["indices"]).reshape(-1, 3).astype(int)
            material = BALL if node["name"] == "ball" else g["materials"][p["material"]]
            spans = material.get("extras", {}).get("crewPaint")
            paint = np.repeat([name for name, _ in spans], [n for _, n in spans])[tri] if spans else None
            out.append((pos[tri], nor[tri], shade[tri], material, paint))
        for child in node.get("children", []):
            walk(child, m)

    for root in g["scenes"][0]["nodes"]:
        walk(root, np.eye(4))
    return out


def spin(axis, degrees):
    c, s = math.cos(math.radians(degrees)), math.sin(math.radians(degrees))
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]] if axis == "x" else [[c, -s, 0], [s, c, 0], [0, 0, 1]])


def linear(colour):
    return np.array([(int(colour[i:i + 2], 16) / 255) ** 2.2 for i in (1, 3, 5)])


def picture(key, path, palette, cells, turn_by=None, tilt=None, cell_px=CELL_PX, pattern=None, gleam=0.5, clear_parts=False):
    # What is lit behind a clear part is what reads at this size. Kept ones are drawn last, over the rest.
    parts = sorted((p for p in triangles(path) if clear_parts or key in CLEAR or "glass" not in p[3]["name"]), key=lambda p: "glass" in p[3]["name"])
    turn = spin("x", TILT.get(key, 14) if tilt is None else tilt) @ spin("z", -108 - (TURN.get(key, 0) if turn_by is None else turn_by)) @ spin("x", -90 if key in LAID else 0)
    axes = lambda v: np.stack([v[..., 0], -v[..., 2], v[..., 1]], -1) @ turn.T  # noqa: E731
    w, h = cells[0] * cell_px * SAMPLES, cells[1] * cell_px * SAMPLES
    placed = [axes(p[0]) * 32 for p in parts]
    # What is painted on the shell: for each part, coordinates on it and what they say about a place.
    marks = pattern(parts) if pattern else {}
    every = np.concatenate([p.reshape(-1, 3) for p in placed])
    lo, hi = every.min(0), every.max(0)
    mid, scale = (lo + hi) / 2, 0.9 * min(w / (hi[0] - lo[0]), h / (hi[2] - lo[2]))
    colour, depth = np.zeros((h, w, 3)), np.full((h, w), 1e9)
    pane, clear = np.zeros((h, w, 3)), np.full((h, w), 1e9)
    unit = lambda v: np.array(v) / np.linalg.norm(v)  # noqa: E731
    key_light, fill = unit([-0.45, -0.65, 0.75]), unit([0.7, -0.5, 0.1])
    for number, (q, (_, normal, shade, material, paint)) in enumerate(zip(placed, parts)):
        slot, pbr = (re.split("[:.]", material["name"]) + [""])[1].split("@")[0] or ("glass" if material["name"].startswith("glass") else ""), material["pbrMetallicRoughness"]
        base, glow = np.array(pbr.get("baseColorFactor", [1, 1, 1, 1])[:3]), np.array(material.get("emissiveFactor", [0, 0, 0]))
        named = palette.get(SLOT.get(slot, slot))
        if named:
            base = linear(named)
            glow = base if glow.any() else glow
        if paint is not None:
            names, which = np.unique(paint, return_inverse=True)
            base = np.array([linear({**FITTINGS, **palette}.get(name, "#ffffff")) for name in names])[which.reshape(paint.shape)]
        n, metal = axes(normal), pbr.get("metallicFactor", 0)
        light = 0.34 + 0.22 * n[..., 2] + 1.05 * np.clip(n @ key_light, 0, 1) + 0.3 * np.clip(n @ fill, 0, 1)
        spec = (0.55 if metal else 0.12) * np.clip(n @ unit(key_light + [0, -1, 0]), 0, 1) ** 18
        lamp, sheen = (1 + gleam * metal) * light[..., None] * shade, spec[..., None] + glow * 1.1
        lit, mark = base * lamp + sheen, marks.get(number)
        x, y, z = (q[..., 0] - mid[0]) * scale + w / 2, h / 2 - (q[..., 2] - mid[2]) * scale, q[..., 1]
        area = (y[:, 1] - y[:, 2]) * (x[:, 0] - x[:, 2]) + (x[:, 2] - x[:, 1]) * (y[:, 0] - y[:, 2])
        for i in np.nonzero(np.abs(area) > 1e-6)[0]:
            x0, x1 = max(0, int(x[i].min())), min(w - 1, int(x[i].max()) + 1)
            y0, y1 = max(0, int(y[i].min())), min(h - 1, int(y[i].max()) + 1)
            gx, gy = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
            u = ((y[i, 1] - y[i, 2]) * (gx - x[i, 2]) + (x[i, 2] - x[i, 1]) * (gy - y[i, 2])) / area[i]
            v = ((y[i, 2] - y[i, 0]) * (gx - x[i, 2]) + (x[i, 0] - x[i, 2]) * (gy - y[i, 2])) / area[i]
            t = 1 - u - v
            d, box = u * z[i, 0] + v * z[i, 1] + t * z[i, 2], np.s_[y0:y1 + 1, x0:x1 + 1]
            seen = (u >= -1e-6) & (v >= -1e-6) & (t >= -1e-6) & (d < (clear if slot == "glass" else depth)[box])
            mix = lambda a: u[..., None] * a[i, 0] + v[..., None] * a[i, 1] + t[..., None] * a[i, 2]  # noqa: E731, B023
            shown = mix(lit)[seen]
            if mark:
                there, paints = mark[1](mix(mark[0])[seen])
                shown = np.where(there[:, None], paints * mix(lamp)[seen] + mix(sheen)[seen], shown)
            if slot == "glass":  # Only the nearest pane counts, so the order of its triangles does not matter.
                clear[box][seen], pane[box][seen] = d[seen], shown
                continue
            depth[box][seen] = d[seen]
            colour[box][seen] = shown
    glass = clear < depth
    colour[glass] = np.where((depth < 1e8)[glass][:, None], colour[glass] * 0.68 + pane[glass] * 0.32, pane[glass] * 0.62)
    depth = np.minimum(depth, clear)
    hit, shadow = depth < 1e8, np.zeros((h, w))
    for reach in (0.2, 0.5, 0.9):  # Contact shade, voxels.
        o = max(1, int(reach * scale))
        for dx, dy in ((o, 0), (-o, 0), (0, o), (0, -o)):
            near = np.full((h, w), 1e9)
            near[max(0, dy):h + min(0, dy), max(0, dx):w + min(0, dx)] = depth[max(0, -dy):h + min(0, -dy), max(0, -dx):w + min(0, -dx)]
            shadow += np.clip(np.where(near < 1e8, depth - near, 0), 0, 1.2) / 14.4
    colour = np.clip(1 - np.exp(-1.9 * colour * (1 - 0.55 * shadow)[..., None]), 0, 1) ** (1 / 2.2)
    shrink = lambda m: m.reshape(h // SAMPLES, SAMPLES, w // SAMPLES, SAMPLES, -1).mean((1, 3))  # noqa: E731
    alpha = shrink(hit[..., None].astype(float))
    rgb = shrink(colour * hit[..., None]) / np.maximum(alpha, 1e-6)
    return Image.fromarray((np.concatenate([rgb, alpha], -1) * 255 + 0.5).astype(np.uint8), "RGBA")


def bake(job):
    key, spec = job
    name = key.removeprefix("item.")
    model = ROOT / "assets/runtime" / spec["url"].removeprefix("/assets/")
    # Distinguish goods sharing a mesh without recolouring the metal crystal holder.
    palette = spec["palette"]
    if name == "part_titanium_sponge":
        palette = {"suit_primary": "#c2e1f2", "metal": "#97aec9", "dark": "#43567a", "accent": "#235fcf"}
    elif name == "part_charged_crystal":
        palette = {"suit_primary": "#ffae17"}
    # The core fills a 16 by 12 grid. Keep the aspect and limit the supersampled canvas.
    image = picture(name, model, palette, spec["cells"], cell_px=32 if name == "station_core" else CELL_PX)
    OUT.mkdir(parents=True, exist_ok=True)
    image.save(OUT / f"{name}.png", optimize=True)
    pin = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()  # noqa: E731
    return key, {"sha256": pin(OUT / f"{name}.png"), "model": pin(model), "cells": spec["cells"], **({"suit": spec["suit"]} if "suit" in spec else {})}


def main():
    jobs = wanted()
    kept = {k: v for k, v in json.loads(CATALOG.read_text())["items"].items() if k in jobs}
    todo = [(k, v) for k, v in jobs.items() if not sys.argv[1:] or k.removeprefix("item.") in sys.argv[1:]]
    with ProcessPoolExecutor(3) as pool:
        kept |= dict(pool.map(bake, todo))
    CATALOG.write_text(json.dumps({"items": dict(sorted(kept.items()))}, indent=2) + "\n")
    print(len(todo), "pictures;", len(kept), "in the catalogue")


if __name__ == "__main__":
    main()
