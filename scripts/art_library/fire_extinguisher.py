"""blender -b --factory-startup -noaudio -P scripts/art_library/fire_extinguisher.py
Then build_item_icons.py fire_extinguisher fire_extinguisher_old and build_inventory_icon_bounds.py.

The fire extinguisher, a battered one of the same make, and the board they hang on (issue #3000).
Drawn standing, in decimetres: front -Y, the grip at the origin, the bottle below it. In the file the bottle runs
along -Z and the front looks to +Y, as a gun lies in the hand. The board stands on the floor point of its wall
face, front -Y, and carries its colours in the corners of one mesh, so that every board of a ship is one draw.
"""
import hashlib
import json
import struct
import sys
from math import cos, pi, sin
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from provisions import build as kit  # noqa: E402

fillet, ring = kit.fillet, kit.ring
kit.COLOURS.update({
    "red": ("#e01f1a", .34, 0),
    "rust": ("#a8301f", .62, 0),
    "deep": ("#8f1216", .5, 0),
    "rubber": ("#20242d", .72, 0),
    "alloy": ("#b4c2d0", .32, .3),
    "label": ("#fbf3dc", .5, 0),
    "stained": ("#cdb98c", .75, 0),
    "brass": ("#eeb04a", .36, .3),
    "signal": ("#5dffb0", .35, 0),
    "bare": ("#8d8f94", .5, .3),
})
kit.forms.mesh.SLOTS = tuple(kit.COLOURS)
OUT = kit.OUT
BOTTLE, FOOT, SHOULDER = 1.16, -5.3, -2.02  # radius, and the heights where the body ends
PIVOT = (0, -.86, -1.42)  # the horn swings here from hanging to pointing ahead
HORN = .78  # so far before the pivot it hangs


def flame(s, x=0, z=0):
    """The sign for fire, one size high, counter-clockwise."""
    pts = [(0, 0), (.24, .03), (.38, .2), (.36, .42), (.26, .56), (.22, .42), (.14, .66), (-.02, 1), (-.08, .74), (-.22, .56), (-.36, .4), (-.38, .2), (-.24, .03)]
    return [(x + a * s, z + b * s) for a, b in pts]


def heart(s, x=0, z=0):
    return [(x + a * s, z + b * s) for a, b in [(0, .06), (.14, .1), (.17, .24), (.05, .5), (-.08, .32), (-.16, .22), (-.12, .1)]]


def around(p, slot, outline, z, r, turn, strip=.24):
    """A flat sign wrapped on the bottle: `outline` is (along the skin, up) round the angle `turn` from the front.
    Every triangle is cut into upright strips: a wide one would sink under the round skin."""
    at = lambda a, b: (r * sin(turn + a / r), -r * cos(turn + a / r), z + b)

    def beside(shape, x, side):
        out = []
        for a, b in zip(shape, shape[1:] + shape[:1]):
            if side * (a[0] - x) >= 0:
                out.append(a)
            if (a[0] - x) * (b[0] - x) < 0:
                out.append((x, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])))
        return out

    strip = strip * 2 if p.lod else strip
    for tri in kit.tessellate_polygon([[(a, b, 0) for a, b in outline]]):
        whole = [outline[i] for i in tri]
        area = sum(whole[i - 1][0] * whole[i][1] - whole[i][0] * whole[i - 1][1] for i in range(3))
        whole = whole if area > 0 else whole[::-1]
        first, last = (int(f(a for a, _ in whole) // strip) for f in (min, max))
        for k in range(first, last + 1):
            pts = beside(beside(whole, k * strip, 1), (k + 1) * strip, -1)
            if len({(round(a, 4), round(b, 4)) for a, b in pts}) > 2:
                p.face(slot, [at(*q) for q in pts], [kit.forms.Vector((sin(turn + a / r), -cos(turn + a / r), 0)) for a, _ in pts])


def bottle(p, old):
    red, label = ("rust", "stained") if old else ("red", "label")
    n = 12 if p.lod else 20
    r = BOTTLE
    # Foot ring, body, round shoulder.
    p.lathe("rubber", [(0, FOOT), (r - .1, FOOT), (r + .05, FOOT + .08), (r + .05, FOOT + .42), (r, FOOT + .46)], (0, 0), n, sharp=.5)
    p.lathe(red, [(r, FOOT + .44), (r, SHOULDER - .1), (r * .97, SHOULDER + .06), (r * .84, SHOULDER + .26), (r * .6, SHOULDER + .4), (.5, SHOULDER + .46)], (0, 0), n, sharp=.5)
    # The label goes right round, with a dark line above and below, so it is seen from everywhere.
    lo, hi = -4.42, -2.72
    p.lathe(label, [(r, lo), (r + .025, lo + .01), (r + .025, hi - .01), (r, hi)], (0, 0), n, sharp=.5)
    for z in (lo - .1, hi - .02):
        p.lathe("rubber", [(r, z), (r + .035, z + .01), (r + .035, z + .11), (r, z + .12)], (0, 0), n, sharp=.5)
    skin = r + .036 if not p.lod else r + .05
    for turn in (.95, -.95, pi):
        big = 1.42
        around(p, "deep" if old else "red", flame(big), lo + .13, skin, turn)
        around(p, label, heart(big), lo + .13, skin + .012, turn)
    if old:
        # Dents with bare metal, scratches, and a strap of tape where the band came off.
        for turn, z, s in ((.35, -4.62, .3), (-1.7, -2.15, .27), (2.35, -4.7, .34), (1.7, -2.2, .2)):
            blot = [(s * cos(a) * (1 if i % 2 else .62), s * sin(a) * (.8 if i % 2 else 1.1)) for i, a in enumerate(2 * pi * k / 9 for k in range(9))]
            around(p, "bare", blot, z, r + .008, turn)
        p.lathe("rubber", [(r + .03, -3.3), (r + .06, -3.29), (r + .06, -3.02), (r + .03, -3.01)], (0, 0), n, 0, 2 * pi, sharp=.5)


def head(p, old):
    metal, trim = ("bare", "bare") if old else ("alloy", "brass")
    n = 8 if p.lod else 14
    p.lathe(trim, [(.52, -1.6), (.6, -1.56), (.6, -1.36), (.5, -1.3)], (0, 0), n, sharp=.5)
    # The valve: a broad block that shows under the fist on every side.
    p.cbox(metal, (-.52, .52), (-.7, .76), (-1.44, -.78), .14, .045)
    p.box(trim, (-.56, .56), (.1, .36), (-1.3, -.92), .03)
    # Under the grip a strong frame of two posts.
    for y in ((-1.24, -.84), (.84, 1.24)):
        p.prism("rubber", [(y[0], -1.2), (y[1], -1.2), (y[1], .12), (y[1] - .12, .26), (y[0] + .12, .26), (y[0], .12)], -.26, .26, "x", .05)
    p.box("rubber", (-.26, .26), (-1.1, 1.1), (-1.02, -.74), .035)
    # The bar the hand closes on, with ribs.
    p.slab("stained" if old else "rubber", (-.24, .24), (-.9, .9), (-.2, .24), .11, .03, axis="y")
    if not p.lod:
        for k in range(5):
            y = -.5 + k * .25
            p.slab("rubber", (-.265, .265), (y - .06, y + .06), (-.22, .265), .11, .01, axis="y")
    # Two cheeks on the back post hold the pin of the lever.
    for x in ((-.36, -.24), (.24, .36)):
        p.prism(metal, [(.86, .05), (1.22, .05), (1.22, .5), (1.12, .6), (.96, .6), (.86, .5)], *x, "x", .02)
    p.tube(trim, [(-.42, 1.04, .42), (.42, 1.04, .42)], .1, 8)
    with p.moving("lever", (0, 1.04, .42)):
        # Squeezed against the bar while it sprays. Its nose stands out before the hand.
        p.prism("deep" if old else "red", [(1.1, .3), (1.24, .46), (1.02, .64), (-1.0, .84), (-1.66, .72), (-1.66, .5), (-1.0, .6), (.86, .38)], -.24, .24, "x", .04)


def gauge(p, old):
    """On the right shoulder of the valve, tilted up: the side that looks away from the leg."""
    with p.at(.6, 0, -1.12, pi / 2, -.5):
        n = 10 if p.lod else 16
        p.prism("bare" if old else "brass", ring(.56, n), -.2, .1, "y", .04)
        p.flat("label", ring(.46, n), 0, -.205)
        # From red at the left to green at the right.
        for a0, a1, slot in ((pi * 1.12, pi * .78, "red"), (pi * .78, pi * .42, "brass"), (pi * .42, -pi * .12, "leaf")):
            k = 2 if p.lod else 4
            arc = [a0 + (a1 - a0) * i / k for i in range(k + 1)]
            p.flat(slot, [(.43 * cos(a), .43 * sin(a)) for a in arc] + [(.25 * cos(a), .25 * sin(a)) for a in arc[::-1]], 0, -.214)
        with p.moving("needle", (0, -.22, 0)):
            # Drawn at half: straight up. A quarter turn and a bit to either side is full or empty.
            p.prism("rubber", [(-.07, -.1), (.07, -.1), (.03, .4), (-.03, .4)], -.25, -.225, "y", 0)


def horn(p, old):
    metal = "bare" if old else "alloy"
    n = 10 if p.lod else 16
    x, y, z = PIVOT
    # The swivel stays; the horn hangs from it in front of the label.
    p.prism(metal, [(y + .24 * cos(a), z + .24 * sin(a)) for a in (2 * pi * i / 10 for i in range(10))], -.3, .3, "x", .03)
    p.box(metal, (-.18, .18), (y - .02, -.4), (z - .15, z + .15), .03)
    with p.moving("horn", PIVOT):
        with p.at(0, y - HORN, z):
            p.tube(metal, fillet([(0, HORN - .02, 0), (0, 0, .02), (0, 0, -.6)], .24, False, 3), .15, 8)
            # A grip for the left hand, a red collar, and the wide mouth.
            p.lathe("rubber", [(0, -.36), (.27, -.38), (.27, -1.18), (.22, -1.22)][::-1], (0, 0), n, sharp=.5)
            p.lathe("deep" if old else "red", [(.27, -1.4), (.34, -1.38), (.34, -1.2), (.27, -1.18)], (0, 0), n, sharp=.5)
            p.lathe("rubber", [(0, -2.8), (.4, -2.8), (.5, -3.2), (.6, -3.2), (.5, -2.75), (.36, -2.05), (.27, -1.38)], (0, 0), n, sharp=.5)
            # A pale lip: the end of a dark horn before a dark suit.
            p.lathe("stained" if old else "label", [(.46, -3.24), (.5, -3.36), (.66, -3.36), (.68, -3.3), (.62, -3.1), (.56, -3.08)], (0, 0), n, sharp=.5)


def level(p):
    """Two windows in the skin with the filling behind them. The column shrinks to its lower end."""
    lo, hi = -4.32, -2.82
    for turn in (1.95, -1.95):
        around(p, "rubber", [(-.17, 0), (.17, 0), (.17, hi - lo), (-.17, hi - lo)], lo, BOTTLE + .04, turn)
    with p.moving("level", (0, 0, lo + .08)):
        for turn in (1.95, -1.95):
            around(p, "signal", [(-.1, .08), (.1, .08), (.1, hi - lo - .08), (-.1, hi - lo - .08)], lo, BOTTLE + .052, turn)


def damage(p, old):
    """Torn dents, one at least to every side. Hidden until it is broken."""
    with p.moving("damage", (0, 0, 0)):
        for turn, z, s in ((2.5, -2.55, .46), (-2.5, -2.9, .46), (1.5, -4.55, .36), (-1.2, -2.5, .4)):
            star = [(s * cos(a) * (1.15 if i % 2 else .55), s * sin(a) * (1.1 if i % 2 else .6)) for i, a in enumerate(2 * pi * k / 14 for k in range(14))]
            around(p, "bare", [(a * 1.35, b * 1.3) for a, b in star], z, BOTTLE + .06, turn)
            around(p, "ink", star, z, BOTTLE + .07, turn)


def extinguisher(p, old):
    bottle(p, old)
    head(p, old)
    gauge(p, old)
    horn(p, old)
    level(p)
    damage(p, old)


def board(p):
    """Metres here. A lit shadow board: the outline of the bottle shows when it is gone."""
    def outline(grow):
        r, top, foot = .092 + grow, .92, .545 - grow
        half = [(0, foot), (r - .02, foot), (r, foot + .02), (r, top + .01), (r * .72, top + .055 + grow * .5), (.05 + grow, top + .07 + grow * .6), (.05 + grow, top + .17 + grow), (0, top + .17 + grow)]
        return half + [(-a, b) for a, b in half[-2:0:-1]]

    # Back plate, frame, and the dark field: a red bottle stands out before it, and so does the pale
    # shape of one that is gone.
    p.prism("rubber", kit.forms.octagon(-.25, .4, .25, 1.24, .05), -.05, 0, "y", .012)
    p.prism("ink", kit.forms.octagon(-.205, .445, .205, 1.195, .035), -.056, -.04, "y", 0)
    for x in ((-.25, -.205), (.205, .25)):
        p.box("red", x, (-.095, -.04), (.47, 1.17), .01)
    p.box("red", (-.205, .205), (-.095, -.04), (1.17, 1.24), .01)
    p.flat("label", outline(.026), 0, -.058)
    # Where it is gone, the shape says what belongs here.
    p.flat("red", flame(.3, 0, .6), 0, -.0605)
    p.flat("label", heart(.3, 0, .6), 0, -.0615)
    # The shelf it stands on, and a clamp with two arms.
    p.prism("rubber", [(-.2, -.23), (.2, -.23), (.23, -.2), (.23, -.03), (-.23, -.03), (-.23, -.2)], .47, .515, "z", .01)
    p.box("red", (-.2, .2), (-.24, -.222), (.468, .55), .006)
    for s in (-1, 1):
        x = sorted((s * .105, s * .135))
        p.box("alloy", x, (-.2, -.05), (.84, .885), .008)
        p.box("rubber", sorted((s * .1, s * .14)), (-.225, -.185), (.83, .895), .01)
    # The sign leans out over it: it is read from above as well as from the room.
    with p.at(0, -.235, 1.29, 0, -.62):
        p.prism("red", kit.forms.octagon(-.25, 0, .25, .36, .035), -.03, .02, "y", .01)
        p.flat("label", kit.forms.octagon(-.225, .024, .225, .336, .025), 0, -.0312)
        p.flat("red", kit.forms.octagon(-.21, .039, .21, .321, .02), 0, -.0324)
        # Left the bottle, right the fire.
        q = [(-.045, 0), (.045, 0), (.045, .13), (.018, .16), (.018, .18), (.06, .18), (.06, .205), (-.02, .205), (-.06, .165), (-.06, .11), (-.078, .11), (-.078, .175), (-.03, .225), (.075, .225), (.075, .16), (.045, .16)]
        p.flat("label", [(a - .09, b + .065) for a, b in [(-.05, 0), (.05, 0), (.05, .135), (.022, .165), (.022, .18), (.07, .2), (.07, .222), (-.05, .222), (-.05, .2), (-.022, .18), (-.022, .165), (-.05, .135)]], 0, -.0336)
        p.tube("label", [(-.115, -.034, .272), (-.165, -.034, .262), (-.185, -.034, .215), (-.18, -.034, .16)], .008, 4)
        p.flat("label", flame(.235, .1, .062), 0, -.0336)
        p.flat("red", heart(.235, .1, .062), 0, -.0348)
    # Two strong arms from the wall carry it.
    for x in (-.2, .2):
        p.prism("rubber", [(-.225, 1.27), (-.225, 1.33), (-.02, 1.6), (0, 1.6), (0, 1.2), (-.05, 1.2)], x - .022, x + .022, "x", .006)


# The colours stand in the corners, so all paint of a part is one draw. Only what shines is apart.
FINISH = {"body": ("#ffffff", .4, 0), "metal": ("#ffffff", .32, .35), "signal": ("#5dffb0", .35, 0)}


def pack(p, name, scale, *, sockets=(), shade=None, plain=False):
    """One mesh for the body and one for each moving part, which turns round its own node. Same input, same bytes."""
    group = lambda slot: "signal" if slot == "signal" and not plain else "metal" if kit.COLOURS[slot][2] and not plain else "body"
    blob, views, accessors, materials, meshes, nodes, slots, count = bytearray(), [], [], [], [], [], {}, 0

    def add(data, target, kind, n, type_, **more):
        views.append(dict(buffer=0, byteOffset=len(blob), byteLength=len(data), target=target))
        blob.extend(data)
        blob.extend(b"\0" * (-len(blob) % 4))
        accessors.append(dict(bufferView=len(views) - 1, componentType=kind, count=n, type=type_, **more))
        return len(accessors) - 1

    def material(slot):
        if slot not in slots:
            slots[slot] = len(materials)
            hex_, rough, metal = FINISH[slot]
            row = dict(name=f"tool:{slot}", pbrMetallicRoughness=dict(baseColorFactor=kit.linear(hex_), roughnessFactor=rough, metallicFactor=metal))
            if slot == "signal":
                row["emissiveFactor"] = kit.linear(hex_)[:3]
            materials.append(row)
        return slots[slot]

    f32 = lambda v: struct.unpack("<f", struct.pack("<f", v))[0]
    for part in sorted(set(p.parts)):
        at = kit.forms.Vector(p.hinges.get(part, (0, 0, 0)))
        groups = {}
        for face, slot, normals, tone, own in zip(p.faces, p.slots, p.normals, p.shades, p.parts):
            if own != part:
                continue
            rows, index, seen = groups.setdefault(group(slot), ([], [], {}))
            points, ids = [p.verts[k] for k in face], []
            for v, n in zip(points, normals):
                grey = round(min(1, tone * (shade(v) if shade else 1)), 3)
                tint = [grey] * 3 if group(slot) == "signal" else [round(c * grey, 4) for c in kit.linear(kit.COLOURS[slot][0])[:3]]
                q = v - at
                row = (round(q.x * scale, 5), round(q.z * scale, 5), round(-q.y * scale, 5), round(n.x, 3), round(n.z, 3), round(-n.y, 3), *tint)
                if row not in seen:
                    seen[row] = len(rows)
                    rows.append(row)
                ids.append(seen[row])
            for t in kit.triangles(points, kit.tessellate_polygon):
                t = [ids[k] for k in t]
                if len(set(t)) == 3:
                    index += t
        prims = []
        for slot in sorted(groups):
            rows, index, _ = groups[slot]
            n = len(rows)
            prims.append(dict(attributes=dict(
                POSITION=add(b"".join(struct.pack("<3f", *r[:3]) for r in rows), 34962, 5126, n, "VEC3", min=[f32(min(r[a] for r in rows)) for a in range(3)], max=[f32(max(r[a] for r in rows)) for a in range(3)]),
                NORMAL=add(b"".join(struct.pack("<3f", *r[3:6]) for r in rows), 34962, 5126, n, "VEC3"),
                COLOR_0=add(b"".join(struct.pack("<3f", *r[6:]) for r in rows), 34962, 5126, n, "VEC3"),
            ), indices=add(struct.pack(f"<{len(index)}H", *index), 34963, 5123, len(index), "SCALAR"), material=material(slot)))
            count += len(index) // 3
        label = f"part.{part}" if part else f"item.{name}"
        meshes.append(dict(name=label, primitives=prims))
        nodes.append(dict(name=label, mesh=len(meshes) - 1, **(dict(translation=[round(at.x * scale, 5), round(at.z * scale, 5), round(-at.y * scale, 5)]) if part else {})))
    for label, (x, y, z), parent in sockets:
        at = kit.forms.Vector(p.hinges.get(parent, (0, 0, 0)))
        nodes.append(dict(name=label, translation=[round((x - at.x) * scale, 5), round((z - at.z) * scale, 5), round(-(y - at.y) * scale, 5)]))
        if parent:
            next(n for n in nodes if n["name"] == f"part.{parent}").setdefault("children", []).append(len(nodes) - 1)
    held = {k for n in nodes for k in n.get("children", ())}
    doc = dict(asset=dict(version="2.0", generator="sidereal hand tools"), scene=0, scenes=[dict(nodes=[i for i in range(len(nodes)) if i not in held])], nodes=nodes,
               meshes=meshes, materials=materials, accessors=accessors, bufferViews=views, buffers=[dict(byteLength=len(blob))])
    text = json.dumps(doc, separators=(",", ":"), sort_keys=True).encode()
    text += b" " * (-len(text) % 4)
    body = struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(blob), 0x004E4942) + bytes(blob)
    return struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body, count, len(materials)


def write(file, data, count, colours):
    (OUT / file).write_bytes(data)
    print(file, count, "triangles", colours, "colours", len(data), "bytes")
    return dict(file="field/" + file, sha256=hashlib.sha256(data).hexdigest(), bytes=len(data), tris=count)


def main():
    catalog = json.loads(kit.LIST.read_text())
    for name, old in (("fire_extinguisher", False), ("fire_extinguisher_old", True)):
        files = {}
        for lod in (0, 1):
            p = kit.Fitting(name, (1, 1, 1), "", "locks", lod)
            with p.at(tilt=pi / 2):
                with p.at(turn=pi):
                    extinguisher(p, old)
                    y, z = PIVOT[1] - HORN, PIVOT[2]
                    turned = {k: p.matrix @ kit.forms.Vector(v) for k, v in dict(muzzle=(0, y, z - 3.36), support=(0, y, z - .78)).items()}
            kit.seal(p)
            data = pack(p, name, kit.DM, sockets=[("socket.grip", (0, 0, 0), ""), ("socket.muzzle", turned["muzzle"], "horn"), ("socket.support", turned["support"], "horn")],
                        shade=lambda v: .8 + .2 * min(1, max(0, (5.4 - v.y) / 2.4)))
            files[f"lod{lod}"] = write(name + (".lod1" if lod else "") + ".glb", *data)
        catalog["items"]["item." + name] = {"class": "carry", "two_handed": False, "holster": "belt", "files": files, "palette": {}, "families": {}, "fixedGlow": True}
    kit.LIST.write_text(json.dumps(catalog, indent=2) + "\n")
    # The board, and the bottle as it hangs there: a single draw each.
    p = kit.Fitting("fire_board", (1, 1, 1), "", "locks", 0)
    board(p)
    kit.seal(p)
    write("fire_board.glb", *pack(p, "fire_board", 1, plain=True, shade=lambda v: .84 + .16 * min(1, max(0, (v.z - .4) / .5))))
    for name, old in (("fire_board_bottle", False), ("fire_board_bottle_old", True)):
        p = kit.Fitting(name, (1, 1, 1), "", "locks", 1)
        # Foot on the shelf, the gauge and the sign on the label towards the room, the horn at the side.
        with p.at(0, -1.5, 5.15 - FOOT + .02, -.95):
            extinguisher(p, old)
        for i in [i for i, part in reversed(list(enumerate(p.parts))) if part in ("damage", "needle")]:
            for rows in (p.faces, p.normals, p.slots, p.shades, p.parts, p.pins, p.paints):
                del rows[i]
        p.parts = ["level" if part == "level" else "" for part in p.parts]
        kit.seal(p)
        write(name + ".glb", *pack(p, name, kit.DM, plain=True, shade=lambda v: .82 + .18 * min(1, max(0, (v.z - 5.1) / 2.4))))


main()
