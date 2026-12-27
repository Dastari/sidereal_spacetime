"""blender -b --factory-startup -noaudio -P scripts/art_library/lock_items.py
Then build_item_icons.py bypass_tool precision_bypass card_copier key_card lock_module
and build_inventory_icon_bounds.py. Decimetres, front -Y, grip at the origin.
"""
import hashlib
import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from provisions import build as kit  # noqa: E402

kit.COLOURS.update({
    "rubber": ("#242c39", .76, 0),
    "slate": ("#465972", .45, .2),
    "alloy": ("#a9bbcb", .34, .45),
    "ceramic": ("#f4ebce", .52, 0),
    "amber": ("#f49322", .47, 0),
    "brass": ("#f0b955", .35, .35),
    "blue": ("#2371ad", .54, 0),
    "signal": ("#6df4c0", .35, 0),
})
kit.forms.mesh.SLOTS = tuple(kit.COLOURS)


def plate(p, colour, x, z, w, h, face, depth=.04, cut=.02):
    """A chamfered plate facing the user."""
    p.slab(colour, (x-w/2, x+w/2), (face, face+depth), (z-h/2, z+h/2),
           min(cut, w*.3, h*.3), 0 if p.lod or depth < .06 else .014, axis="y")


def probe(p, fine):
    width, trim = (.72, "brass") if fine else (.92, "amber")
    # Insulated grip with a flared heel and thumb stop.
    p.cbox("rubber", (-.29, .29), (-.24, .24), (-.71, .65), .09, .035)
    p.cbox("slate", (-.34, .34), (-.26, .26), (-.75, -.54), .08, .03)
    if not p.lod:
        for z in (-.42, -.24, -.06, .12, .3):
            plate(p, "slate", 0, z, .38, .066, -.255)
    plate(p, trim, 0, .54, width+.11, .23, -.28, .56, .08)
    plate(p, "slate" if fine else "amber", 0, 1.11, width, 1.12, -.26, .52, .14)
    plate(p, "rubber", 0, 1.27, width-.08, .61, -.295, .11, .07)
    for i, h in enumerate((.10, .27, .19, .35) if fine else (.13, .22, .34)):
        plate(p, "signal", -.18+i*(.12 if fine else .18), 1.08+h/2, .06 if fine else .11, h, -.307)
    for side in (-1, 1):
        x = side*(.215 if fine else .27)
        # Individually insulated jack, ferrule, steel stem and gold contact.
        for slot, z, end, r in (("rubber", 1.58, 1.94, .15), (trim, 1.86, 2.04, .115),
                                ("alloy", 2, 2.75 if fine else 2.48, .046 if fine else .083)):
            p.lathe(slot, [(0,z),(r,z),(r,end-.04),(r*.74,end),(0,end)], (x,0), 6 if p.lod else 10)
        if fine:
            p.lathe("brass", [(0,2.69),(.034,2.69),(.034,2.86),(0,2.99)], (x,0), 6)
            plate(p, "alloy", side*.38, 1.08, .092, .95, -.23, .46)
            if not p.lod:
                for z in (2.18, 2.36):
                    p.lathe("rubber",[(0,z),(.064,z),(.064,z+.055),(0,z+.055)],(x,0),8)
    plate(p, trim if fine else "rubber", 0, .79, .33, .18, -.31, .09, .06)
    if fine:
        for x in (-.25,.25):
            plate(p, "ceramic", x, .79, .088, .15, -.3, .08)


def card(p):
    with p.at(-.88, 0, 0):
        plate(p, "ceramic", 0, 0, 2.16, 1.4, -.053, .106, .12)
        plate(p, "blue", 0, .345, 2.16, .33, -.066)
        plate(p, "amber", .76, .345, .24, .33, -.079)
        plate(p, "slate", -.53, -.19, .59, .49, -.071, .04, .08)
        plate(p, "brass", -.53, -.19, .52, .42, -.082, .04, .07)
        if not p.lod:
            for x in (-.61,-.45):
                plate(p, "slate", x, -.19, .028, .42, -.094)
            for z in (-.26,-.12):
                plate(p, "slate", -.53, z, .52, .028, -.096)
            for z, w in ((-.09,.77),(-.24,.54),(-.39,.33)):
                plate(p, "slate", .08+w/2, z, w, .067, -.072)


def copier(p):
    with p.at(-.87, 0, 0):
        plate(p, "rubber", 0, 0, 2.25, 1.65, -.21, .42, .2)
        plate(p, "blue", 0, .43, 2.18, .72, -.34, .26, .13)
        plate(p, "alloy", 0, -.42, 2.18, .73, -.32, .25, .12)
        plate(p, "rubber", 0, .014, 1.94, .23, -.35, .16)
        # The lip and the card partly inside it show the depth of the slot.
        plate(p, "ceramic", -.12, .014, 1.46, .074, -.83, .62)
        plate(p, "amber", -.12, .013, 1.36, .054, -.84)
        plate(p, "signal", .63, .41, .45, .13, -.36)
        if not p.lod:
            for x in (-.69,-.43,-.17):
                plate(p, "rubber", x, .41, .14, .18, -.38, .08)
            for x in (.43,.55,.67,.79):
                plate(p, "slate", x, -.42, .064, .35, -.34)


def bolt(p):
    # A transverse deadbolt with two mounting ears and a bronze guide.
    plate(p, "slate", 0, 0, 1.68, 1.33, -.41, .82, .16)
    for z in (-.77,.77):
        plate(p, "alloy", 0, z, 1.74, .4, .12, .24, .11)
        for x in (-.55,.55):
            plate(p, "rubber", x, z, .19, .18, .10, .065, .077)
    for side in (-1,1):
        plate(p, "alloy", side*.71, 0, .32, 1.24, -.48, .96, .12)
        if not p.lod:
            for z in (-.38,.38):
                plate(p, "rubber", side*.71, z, .114, .114, -.5)
    plate(p, "brass", .9, 0, .24, .87, -.365, .73, .08)
    plate(p, "alloy", 1.32, 0, .76, .61, -.27, .54, .07)
    plate(p, "rubber", -.02, 0, .95, .86, -.46, .16, .12)
    plate(p, "brass", -.02, 0, .65, .65, -.52, .16, .22)
    plate(p, "rubber", -.02, .04, .21, .27, -.54)
    plate(p, "rubber", -.02, -.11, .11, .24, -.54)


def main():
    catalog = json.loads(kit.LIST.read_text())
    for name, draw in (("bypass_tool", lambda p: probe(p, False)),
                       ("precision_bypass", lambda p: probe(p, True)),
                       ("card_copier", copier), ("key_card", card), ("lock_module", bolt)):
        files = {}
        for lod in (0, 1):
            p = kit.Fitting(name, (1, 1, 1), "", "locks", lod)
            draw(p)
            kit.seal(p)
            data, count, _ = kit.glb(p, name, held=True)
            file = name + (".lod1" if lod else "") + ".glb"
            (kit.OUT / file).write_bytes(data)
            files[f"lod{lod}"] = dict(file="field/"+file, sha256=hashlib.sha256(data).hexdigest(),
                                     bytes=len(data), tris=count)
            print(file, count, "triangles")
        catalog["items"]["item."+name] = {"class":"device", "two_handed":False, "holster":"belt",
                                           "files":files, "palette":{}, "families":{}, "fixedGlow":True}
    kit.LIST.write_text(json.dumps(catalog, indent=2)+"\n")


main()
