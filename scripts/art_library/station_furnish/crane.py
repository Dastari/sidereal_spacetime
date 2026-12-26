"""Cranes, in the parts that move by themselves. The game puts them together and moves them (packages/render/src/cranes).

Yellow and black is what moves; what stands still wears the colours of the faction. z = 0 of runway, truck, girder,
trolley and jib is the top of the rail; z = 0 of the grab is the top of the crate that it holds."""

from math import pi

from forms import GRAPHITE, STEEL, fitting, octagon, panel, ticks
from gantry import bar, column
from plant_hall import block, stripes

YELLOW = "safety"


# ---- what stands ---------------------------------------------------------------------------------------------------
def runway(p, long):
    h = long / 2
    p.slab("primary", (-h, h), (-0.17, 0.17), (-0.2, -0.06), 0 if p.lod else 0.035, 0)
    p.box("primary", (-h, h), (-0.07, 0.07), (-0.42, -0.2), 0, skip="ud")
    p.slab("primary", (-h, h), (-0.17, 0.17), (-0.52, -0.42), 0 if p.lod else 0.035, 0)
    p.box("metal", (-h, h), (-0.05, 0.05), (-0.06, 0), 0, shade=STEEL)
    for s in (0, 1):
        with p.at(0, 0, 0, pi * s):
            p.plate("accent", -h, -0.36, h, -0.27, -0.072, 0)
    p.solid()


for size in (1, 4):
    fitting(f"crane.runway.{size}", (size, 0.34, 0.52), f"Runway of a crane with its rail, {size} m", "crane")(lambda p, n=size: runway(p, n))


@fitting("crane.pillar", (1.55, 0.7, 2.78), "Pillar below a crane runway", "crane")
def _(p):
    top = 3.3 - 0.52
    column(p, "secondary", (-0.35, 0.35), (-0.35, 0.35), (0, 0.12), 0.1, shade=1.1, skip="d")
    column(p, "primary", (-0.2, 0.2), (-0.2, 0.2), (0.12, top - 0.2), 0.065, skip="ud")
    column(p, "accent", (-0.21, 0.21), (-0.21, 0.21), (1.5, 1.74), 0.068)
    column(p, "secondary", (-0.3, 0.3), (-0.26, 0.26), (top - 0.2, top), 0.07, shade=1.3)
    for s in (-1, 1):
        bar(p, "secondary", (s * 0.16, 0, top - 0.72), (s * 0.72, 0, top - 0.04), 0.07, 0.02, 1.4)
    p.solid((-0.24, -0.24, 0.24, 0.24, 3.3))


# ---- the bridge ----------------------------------------------------------------------------------------------------
@fitting("crane.truck", (2.04, 0.5, 0.46), "Wheels of a crane bridge on one rail", "crane")
def _(p):
    with p.pin(YELLOW):
        p.slab("primary", (-0.95, 0.95), (-0.2, 0.2), (0.07, 0.46), 0.05, 0.016)
    for x in (-0.66, 0.66):
        for s in (-1, 1):
            with p.at(x, s * 0.205, 0.17, 0 if s < 0 else pi):
                p.cylinder_front("dark", 0, 0, 0.17, 0.02, 0.05, 14)
                p.cylinder_front("metal", 0, 0, 0.07, -0.02, 0.02, 10, shade=STEEL)
    for s in (-1, 1):
        p.box("dark", sorted((s * 0.95, s * 1.02)), (-0.13, 0.13), (0.12, 0.36), 0.01)
    for turn in (0, pi):
        with p.at(0, 0, 0, turn):
            ticks(p, -0.4, 0.19, 0.8, 0.16, -0.204)
    p.solid()


@fitting("crane.girder.1", (1, 1.3, 0.54), "Two girders of a crane bridge, 1 m of its span", "crane")
def _(p):
    """Along X. The trolley runs on top, the ropes go down between."""
    for y in (-0.5, 0.5):
        with p.pin(YELLOW):
            p.slab("primary", (-0.5, 0.5), (y - 0.13, y + 0.13), (0.1, 0.5), 0.035, 0.012)
        p.box("metal", (-0.5, 0.5), (y - 0.035, y + 0.035), (0.5, 0.54), 0, shade=STEEL, skip="lrd")
    for s in (0, 1):
        with p.at(0, 0, 0, pi * s):
            p.flat("dark", [(-0.32, 0.2), (-0.02, 0.2), (0.2, 0.4), (-0.1, 0.4)], 0, -0.634)
    p.solid()


@fitting("crane.trolley", (1.2, 1.36, 0.56), "Trolley of a crane with its winch", "crane")
def _(p):
    """z = 0 lies on the rails of the girders."""
    p.cbox("primary", (-0.55, 0.55), (-0.62, 0.62), (0.08, 0.2), 0.08, 0.02)
    for x in (-0.38, 0.38):
        for y in (-0.5, 0.5):
            p.box("dark", (x - 0.12, x + 0.12), (y - 0.07, y + 0.07), (0, 0.12), 0.02)
    with p.at(0, 0, 0.36, pi / 2):
        p.tube("metal", [(-0.4, 0, 0), (0.4, 0, 0)], 0.17, 14, shade=GRAPHITE * 1.6)
        for x in (-0.42, 0.0, 0.42):
            p.tube("accent", [(x - 0.03, 0, 0), (x + 0.03, 0, 0)], 0.2, 14)
    p.cbox("secondary", (-0.5, -0.24), (-0.3, 0.3), (0.2, 0.5), 0.05, 0.02, shade=1.4)
    p.solid()


@fitting("crane.grab", (1.2, 1.2, 0.6), "Grab of a crane: a frame with four jaws for a crate", "crane")
def _(p):
    with p.pin(YELLOW):
        for y in (-0.36, 0.36):
            p.slab("primary", (-0.46, 0.46), (y - 0.07, y + 0.07), (0.04, 0.18), 0.03, 0.012)
        p.slab("primary", (-0.09, 0.09), (-0.36, 0.36), (0.05, 0.2), 0.03, 0.012, axis="y")
    p.cbox("dark", (-0.2, 0.2), (-0.16, 0.16), (0.18, 0.46), 0.06, 0.02)
    p.cbox("accent", (-0.21, 0.21), (-0.17, 0.17), (0.27, 0.36), 0.062, 0.01)
    for x in (-0.47, 0.47):
        for y in (-0.36, 0.36):
            p.box("secondary", (x - 0.05, x + 0.05), (y - 0.08, y + 0.08), (-0.3, 0.16), 0.014, shade=1.3)
    p.solid()


@fitting("crane.rope", (0.36, 0.24, 1), "Ropes of a crane, 1 m; the game draws them longer or shorter", "crane")
def _(p):
    # Thick enough to be more than one dot from far away.
    half = 0.04 if p.lod else 0.022
    for x in (-0.13, 0.13):
        if p.lod:
            p.prism("dark", [(x - half, -half), (x + half, -half), (x, half)], 0, 1, "z", 0)
            continue
        p.box("dark", (x - half, x + half), (-half, half), (0, 1), 0, skip="ud")
    p.solid()


# ---- jib crane -----------------------------------------------------------------------------------------------------
@fitting("crane.jib.mast", (0.9, 0.9, 3.1), "Column of a jib crane", "crane")
def _(p):
    p.cbox("secondary", (-0.45, 0.45), (-0.45, 0.45), (0, 0.14), 0.12, 0.02, shade=1.1)
    p.lathe("primary", [(0.24, 0.14), (0.22, 0.3), (0.2, 2.86)], (0, 0), 18)
    p.lathe("accent", [(0.215, 1.5), (0.225, 1.52), (0.225, 1.72), (0.215, 1.74)], (0, 0), 18)
    p.lathe("dark", [(0.27, 2.86), (0.27, 3.0), (0, 3.0)], (0, 0), 18)
    for i in range(4):
        with p.at(0, 0, 0, pi / 4 + i * pi / 2):
            p.prism("secondary", [(0.2, 0.14), (0.42, 0.14), (0.2, 0.62)], -0.03, 0.03, "y", 0, shade=1.3)
    p.solid((-0.3, -0.3, 0.3, 0.3, 3.1))


@fitting("crane.jib.arm", (4.8, 0.5, 0.9), "Turning arm of a jib crane, reaches 4 m to +X", "crane")
def _(p):
    """z = 0 is the top of its column, the origin its turning point."""
    with p.pin(YELLOW):
        p.cbox("primary", (-0.34, 0.34), (-0.3, 0.3), (0.0, 0.62), 0.08, 0.02)
        p.slab("primary", (0.3, 4.3), (-0.15, 0.15), (0.06, 0.36), 0.04, 0.014)
        bar(p, "primary", (0.2, 0, 0.56), (2.6, 0, 0.36), 0.07, 0.02, paint=YELLOW)
    p.box("dark", (4.3, 4.38), (-0.12, 0.12), (0.08, 0.34), 0.012)
    p.cbox("dark", (-0.62, -0.34), (-0.24, 0.24), (0.06, 0.5), 0.05, 0.02)
    for s in (0, 1):
        with p.at(0, 0, 0, pi * s):
            for i in range(4):
                x = (1.2 + i * 0.8) * (1 if s == 0 else -1)
                p.flat("dark", [(x - 0.18, 0.13), (x + 0.02, 0.13), (x + 0.16, 0.29), (x - 0.04, 0.29)], 0, -0.154)
    p.solid()


@fitting("crane.jib.trolley", (0.5, 0.56, 0.4), "Trolley of a jib crane, hangs below the arm", "crane")
def _(p):
    p.cbox("primary", (-0.25, 0.25), (-0.26, 0.26), (-0.2, 0.04), 0.06, 0.018)
    for s in (-1, 1):
        p.box("secondary", (-0.16, 0.16), sorted((s * 0.16, s * 0.22)), (0.0, 0.2), 0.012, shade=1.3)
    p.solid()


# ---- dock crane ----------------------------------------------------------------------------------------------------
@fitting("crane.portal", (8.4, 3.4, 4.9), "Dock crane: a portal on two rails with a boom over the ship, 8 m", "crane")
def _(p):
    """Runs along Y on rails at x = -3 and x = 0; the boom reaches to x = +5."""
    for x in (-3.0, 0.0):
        with p.pin(YELLOW):
            p.slab("primary", (x - 0.22, x + 0.22), (-1.6, 1.6), (0.12, 0.5), 0.06, 0.02, axis="y")
        for y in (-1.15, 1.15):
            p.box("dark", (x - 0.26, x + 0.26), (y - 0.24, y + 0.24), (0, 0.3), 0.03)
            bar(p, "primary", (x, y, 0.45), (x, y * 0.62, 3.9), 0.17, 0.05)
            p.cbox("accent", (x - 0.2, x + 0.2), (y * 0.87 - 0.2, y * 0.87 + 0.2), (1.5, 1.74), 0.06, 0.012)
        p.slab("primary", (x - 0.2, x + 0.2), (-0.9, 0.9), (3.6, 3.95), 0.05, 0.02, axis="y")
    for y in (-0.5, 0.5):
        with p.pin(YELLOW):
            p.slab("primary", (-3.4, 5.0), (y - 0.14, y + 0.14), (3.95, 4.4), 0.05, 0.016)
        p.box("metal", (-3.3, 4.9), (y - 0.035, y + 0.035), (4.4, 4.44), 0, shade=STEEL, skip="d")
        for i in range(9):
            for s in (0, 1):
                x = (-2.9 + i * 0.95) * (1 if s == 0 else -1)
                with p.at(0, y, 0, pi * s):
                    p.flat("dark", [(x - 0.22, 4.06), (x + 0.02, 4.06), (x + 0.2, 4.29), (x - 0.04, 4.29)], 0, -0.144)
    for x in (-3.36, 4.96):
        p.box("dark", (x - 0.08, x + 0.08), (-0.6, 0.6), (4.0, 4.36), 0.02)
    p.cbox("secondary", (-3.3, -2.3), (0.68, 1.5), (3.2, 4.3), 0.1, 0.03, shade=1.3)
    p.plate("emit_a", -3.1, 3.7, -2.5, 4.1, 0.677, 0.03, shade=0.35)
    p.solid(*((x - 0.3, y - 0.3, x + 0.3, y + 0.3, 4.0) for x in (-3, 0) for y in (-1.15, 1.15)))


@fitting("crane.track.2", (2, 0.5, 0.06), "Rail in the floor below a dock crane, 2 m", "crane")
def _(p):
    p.box("dark", (-1, 1), (-0.22, 0.22), (0, 0.02), 0, skip="d")
    if p.lod:
        p.plate("metal", -1, -0.05, 1, 0.05, 0.055, 0, plane="top", shade=STEEL)
    else:
        p.box("metal", (-1, 1), (-0.05, 0.05), (0.02, 0.055), 0, shade=STEEL, skip="d")
    with p.pin(YELLOW):
        for y in (-0.2, 0.2):
            p.plate("primary", -1, y - 0.02, 1, y + 0.02, 0.023, 0, plane="top")
    p.solid()


# ---- robot arm -----------------------------------------------------------------------------------------------------
@fitting("crane.arm.foot", (1, 1, 0.55), "Foot of a robot arm", "crane")
def _(p):
    p.cbox("secondary", (-0.48, 0.48), (-0.48, 0.48), (0, 0.16), 0.14, 0.02, shade=1.2)
    p.lathe("primary", [(0.38, 0.16), (0.34, 0.42), (0.34, 0.5), (0, 0.5)], (0, 0), 20)
    p.solid((-0.45, -0.45, 0.45, 0.45, 2.2))


@fitting("crane.arm.turn", (0.8, 0.8, 0.7), "Turning shoulder of a robot arm; its joint is 0.42 m up", "crane")
def _(p):
    with p.pin(YELLOW):
        p.lathe("primary", [(0.32, 0.0), (0.32, 0.14), (0.24, 0.2), (0, 0.2)], (0, 0), 18)
        for y in (-0.24, 0.24):
            p.prism("primary", octagon(-0.2, 0.12, 0.2, 0.62, 0.1), y - 0.06, y + 0.06, "y", 0.014)
    p.tube("dark", [(0, -0.34, 0.42), (0, 0.34, 0.42)], 0.13, 14)
    p.solid()


def link(p, long, half):
    """From its joint at the origin along +X to the next joint."""
    with p.pin(YELLOW):
        p.prism("primary", octagon(-0.17, -0.17, long + 0.15, 0.17, 0.09), -half, half, "y", 0.02)
    for s in (0, 1):
        with p.at(0, 0, 0, pi * s):
            w = 1 if s == 0 else -1
            panel(p, "dark", *sorted((w * 0.26, w * (long - 0.24)))[:1], -0.07, sorted((w * 0.26, w * (long - 0.24)))[1], 0.07, -half, 0.03, 0.012)
    p.tube("dark", [(long, -half - 0.05, 0), (long, half + 0.05, 0)], 0.11, 12)
    p.solid()


fitting("crane.arm.lower", (1.6, 0.36, 0.34), "Lower half of a robot arm, 1.2 m", "crane")(lambda p: link(p, 1.2, 0.15))
fitting("crane.arm.upper", (1.5, 0.28, 0.34), "Upper half of a robot arm, 1.1 m", "crane")(lambda p: link(p, 1.1, 0.12))


@fitting("crane.arm.hand", (0.6, 0.6, 0.5), "Hand of a robot arm; z = 0 is its joint, it hangs down", "crane")
def _(p):
    p.lathe("primary", [(0.0, -0.22), (0.15, -0.22), (0.15, 0.06), (0, 0.06)], (0, 0), 14)
    p.cbox("dark", (-0.27, 0.27), (-0.13, 0.13), (-0.32, -0.22), 0.04, 0.012)
    with p.pin(YELLOW):
        for x in (-0.24, 0.24):
            p.box("primary", (x - 0.035, x + 0.035), (-0.11, 0.11), (-0.52, -0.3), 0.012)
    p.solid()


# ---- the desk ------------------------------------------------------------------------------------------------------
@fitting("crane.desk", (1.24, 0.7, 1.42), "Control desk of a crane: levers and a picture of its field", "crane")
def _(p):
    from forms import screen

    p.prism("secondary", [(-0.3, 0), (0.33, 0), (0.33, 1.0), (0.14, 1.0), (-0.32, 0.72), (-0.32, 0.6)], -0.56, 0.56, "x", 0.02, shade=1.3)
    for s in (-1, 1):
        p.prism("primary", [(-0.34, 0), (0.35, 0), (0.35, 1.05), (0.12, 1.05), (-0.35, 0.76)], s * 0.58 - 0.04, s * 0.58 + 0.04, "x", 0.014)
    p.box("dark", (-0.42, 0.42), (0.16, 0.22), (1.0, 1.42), 0.014)
    screen(p, -0.38, 1.04, 0.76, 0.34, 0.156, "map")
    for x in (-0.3, 0.3):
        p.tube("metal", [(x, -0.1, 0.85), (x, -0.13, 1.03)], 0.02, 6)
        with p.pin(YELLOW):
            p.box("primary", (x - 0.045, x + 0.045), (-0.18, -0.09), (1.0, 1.09), 0.014)
    with p.pin("signal"):
        p.box("trim", (-0.06, 0.06), (-0.16, -0.04), (0.84, 0.92), 0.012)
