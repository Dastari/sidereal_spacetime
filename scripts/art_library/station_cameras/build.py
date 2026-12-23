"""The security camera of a station (#728), built with the station kit's own forms and paint slots.

blender -b --factory-startup -noaudio -P build.py -- OUT.glb
Two pieces, near and far version. Metres, Z up. `camera.arm`: origin on the floor at the wall's face, the
room at -Y. Its conduit starts at the height walls are cut to, so it never hangs in the air. `camera.head`:
origin in the joint it turns on, looks to -Y and a little down; its lamp is a `.signal` part."""

import sys
from math import pi, radians
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent / "station_kit")]
sys.dont_write_bytecode = True

import glb  # noqa: E402
from mesh import Piece  # noqa: E402

GRAPHITE, STEEL = 0.20, 0.42
CUT = 1.1  # STATION_CUT_M in packages/render/src/station/pieces.ts
ARM = 0.42  # CAMERA_ARM_M and CAMERA_LENS_M in packages/content/src/station-cameras.ts
LENS = 2.7


def arm():
    p = Piece("camera.arm", (1, 1, 4))
    top = LENS + 0.30
    # Conduit up the wall, in two clips.
    p.box("metal", (-0.05, 0.05), (-0.055, 0.0), (CUT, top - 0.2), 0.012, 1, GRAPHITE * 1.5, "b")
    for z in (CUT + 0.35, CUT + 1.05):
        p.box("metal", (-0.085, 0.085), (-0.075, 0.0), (z, z + 0.07), 0.012, 1, STEEL, "b")
    # Wall plate with chamfered corners and the bracket out of it.
    c = 0.05
    w, z0, z1 = 0.17, top - 0.42, top + 0.06
    p.prism("primary", [(-w + c, z0), (w - c, z0), (w, z0 + c), (w, z1 - c), (w - c, z1), (-w + c, z1), (-w, z1 - c), (-w, z0 + c)], -0.07, 0.0, "y", 0.016, 2)
    p.box("accent", (-0.10, 0.10), (-0.08, -0.06), (z0 + 0.05, z0 + 0.09), 0.006, skip="b")
    p.prism("metal", [(-0.05, top - 0.26), (-0.05, top - 0.02), (-ARM - 0.07, top - 0.02), (-ARM - 0.07, top - 0.10), (-ARM + 0.06, top - 0.10)],
            -0.05, 0.05, "x", 0.014, 2, GRAPHITE * 1.7)
    # Collar the head turns in.
    p.cylinder("metal", (0, -ARM), 0.085, (LENS + 0.10, top - 0.08), 14, 0.012, STEEL, bottom=True)
    return p


def head():
    p = Piece("camera.head", (1, 1, 1))
    p.cylinder("dark", (0, 0), 0.06, (0.04, 0.13), 12, 0.0)
    with p.at(0, 0, 0, 0, radians(16)):
        # Body: a graphite tub under a pale shell, long enough to read from the game's height.
        p.box("metal", (-0.115, 0.115), (-0.30, 0.20), (-0.11, 0.03), 0.025, 2, GRAPHITE * 1.4)
        p.prism("primary", [(-0.15, -0.02), (-0.15, 0.05), (-0.10, 0.10), (0.10, 0.10), (0.15, 0.05), (0.15, -0.02)], -0.40, 0.17, "y", 0.02, 2)
        p.box("secondary", (-0.10, 0.10), (-0.16, 0.10), (0.095, 0.112), 0.006, skip="d")
        p.box("accent", (-0.152, 0.152), (0.02, 0.06), (-0.018, 0.04), 0.005)
        # Lens: ring, dark glass and the lamp round it.
        with p.at(0, -0.30, -0.035, 0, pi / 2):
            p.lathe("metal", [(0.095, 0.0), (0.095, 0.075), (0.078, 0.085), (0.078, 0.05), (0.0, 0.05)], sides=18, shade=STEEL)
            with p.signal():
                p.lathe("emit_a", [(0.076, 0.052), (0.074, 0.066), (0.056, 0.066), (0.054, 0.052)], sides=18)
            p.lathe("dark", [(0.052, 0.05), (0.045, 0.072), (0.02, 0.082), (0.0, 0.084)], sides=14)
        # Cooling ribs at the back and a tail lamp on top that shows from above.
        for k in range(4):
            y = 0.09 + 0.03 * k
            p.box("dark", (-0.122, 0.122), (y, y + 0.012), (-0.09, 0.0), 0.0)
        with p.signal():
            p.box("emit_a", (-0.08, 0.08), (-0.365, -0.285), (0.10, 0.128), 0.008, skip="d")
    return p


rows = []
for make in (arm, head):
    Piece.lod = 0
    near = make()
    Piece.lod = 1
    rows.append((near.name, near, make(), dict(cells=near.size, collision=[])))
    Piece.lod = 0
out = Path(sys.argv[sys.argv.index("--") + 1])
out.parent.mkdir(parents=True, exist_ok=True)
print("CAMERA", glb.write(out, rows, dict(group="cameras")), out.stat().st_size, "bytes")
