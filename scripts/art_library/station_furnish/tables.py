"""What lies on a table when people eat there: trays with a meal, a place laid for a guest, things for the middle.
Everything keeps its own paint set, and nothing is in the way of a person. Front (the eater) is at -Y."""

from math import cos, sin, tau

from forms import cut_rect, fitting
from goods import bottle, bowl, cup
from green import rosette


def dish(p, x, y, z, r=0.10, slot="primary"):
    """A flat plate with a raised rim."""
    with p.pin("paper"):
        p.lathe(slot, [(r * 0.62, z), (r, z + 0.014), (r, z + 0.018), (r * 0.70, z + 0.010), (0, z + 0.010)], (x, y), 16, sharp=0.5, shade=1.05)


def cutlery(p, x, y, z, turn=0.0):
    """Fork and knife side by side."""
    with p.at(x, y, z, turn):
        for dx, w in ((-0.016, 0.014), (0.016, 0.009)):
            p.box("metal", (dx - 0.005, dx + 0.005), (-0.085, 0.02), (0, 0.005), 0, skip="d", shade=1.4)
            p.box("metal", (dx - w / 2 - 0.002, dx + w / 2 + 0.002), (0.02, 0.085), (0, 0.004), 0, skip="d", shade=1.4)


def napkin(p, x, y, z, turn=0.0, slot="trim"):
    with p.at(x, y, z, turn), p.pin("paper"):
        p.box(slot, (-0.045, 0.045), (-0.06, 0.06), (0, 0.008), 0.003, skip="d")


def tray(p, slot):
    """A tray with a raised edge, 42 by 32 cm."""
    o = lambda k: cut_rect((-0.21 + k, 0.21 - k), (-0.16 + k, 0.16 - k), 0.035)
    p.loft(slot, [(0, o(0.012)), (0.022, o(0))], 0.004, 1, 1.0, (), "d")
    p.loft("dark", [(0.0225, o(0.014)), (0.0228, o(0.016))], 0, 1, 2.4, (), "d")


@fitting("meal.stew", (0.42, 0.32, 0.15), "Tray with a bowl of stew, bread and a cup", "tables", "fit:warm")
def _(p):
    tray(p, "accent")
    with p.pin("pack:b"):
        bowl(p, -0.075, 0.02, 0.023, "trim", 0.085)
        # The stew itself: a dish of orange with green on it.
        p.lathe("primary", [(0.066, 0.121), (0.05, 0.126), (0, 0.128)], (-0.075, 0.02), 14, sharp=0.4)
    with p.pin("leaf"):
        for i in range(5):
            a = tau * i / 5
            p.box("accent", (-0.083 + 0.035 * cos(a), -0.067 + 0.035 * cos(a)), (0.013 + 0.035 * sin(a), 0.027 + 0.035 * sin(a)), (0.124, 0.134), 0.002)
    with p.pin("wood"):
        p.box("accent", (0.04, 0.13), (-0.125, -0.07), (0.023, 0.062), 0.014, 2, 1.25)
    with p.pin("pack:a"):
        cup(p, 0.13, 0.075, 0.023, "trim", 0.11, 0.036)
    cutlery(p, 0.165, -0.05, 0.023)
    p.solid()


@fitting("meal.plate", (0.42, 0.32, 0.15), "Tray with a plate of dumplings, greens and a glass", "tables", "fit:warm")
def _(p):
    tray(p, "secondary")
    dish(p, -0.06, 0.0, 0.023, 0.115)
    with p.pin("wood"):
        for x, y in ((-0.105, 0.03), (-0.06, 0.055), (-0.105, -0.025)):
            p.box("metal", (x - 0.026, x + 0.026), (y - 0.022, y + 0.022), (0.034, 0.066), 0.014, 2, 1.3)
    with p.pin("leaf"):
        for x, y, h in ((-0.02, 0.02, 0.055), (0.005, -0.015, 0.050), (-0.03, -0.045, 0.052)):
            p.box("primary", (x - 0.02, x + 0.02), (y - 0.017, y + 0.017), (0.034, h), 0.008, 1, 1.2)
    with p.pin("pack:a"):
        p.lathe("accent", [(0.028, 0.023), (0.034, 0.090), (0.030, 0.095), (0, 0.093)], (0.125, 0.085), 10, sharp=0.5)
    napkin(p, 0.135, -0.05, 0.023, 0.1, "accent")
    cutlery(p, 0.135, -0.05, 0.031, 0.1)
    p.solid()


@fitting("meal.eaten", (0.42, 0.32, 0.13), "Tray that somebody left: an empty plate and a crumpled napkin", "tables", "fit:warm")
def _(p):
    tray(p, "accent")
    dish(p, -0.06, 0.02, 0.023, 0.105)
    with p.pin("wood"):
        for x, y in ((-0.09, 0.03), (-0.05, -0.01), (-0.03, 0.05)):
            p.box("trim", (x - 0.008, x + 0.008), (y - 0.006, y + 0.006), (0.034, 0.041), 0.001)
    cutlery(p, -0.055, 0.02, 0.040, -0.9)
    with p.pin("paper"):
        p.box("primary", (0.075, 0.135), (-0.095, -0.045), (0.023, 0.056), 0.014, 1, 0.95)
        p.box("primary", (0.105, 0.155), (-0.075, -0.030), (0.023, 0.044), 0.010, 1, 0.88)
    with p.pin("pack:a"):
        cup(p, 0.13, 0.075, 0.023, "trim", 0.10, 0.034)
    p.solid()


@fitting("place.set", (0.36, 0.28, 0.12), "A place laid for a guest: plate, folded napkin, cutlery and a glass", "tables", "fit:warm")
def _(p):
    with p.pin("wood"):
        p.box("secondary", (-0.18, 0.18), (-0.14, 0.14), (0, 0.006), 0.002, shade=1.3, skip="d")
    dish(p, -0.02, -0.02, 0.006, 0.105)
    with p.pin("pack:a"):
        p.prism("primary", [(-0.035, 0.020), (0.035, 0.020), (0.0, 0.075)], -0.055, 0.045, "y", 0.004)
    cutlery(p, 0.125, -0.02, 0.006)
    with p.pin("lamp"):
        p.lathe("glass", [(0.022, 0.006), (0.030, 0.095)], (0.13, 0.095), 10)
        p.lathe("trim", [(0.026, 0.006), (0.026, 0.012), (0, 0.012)], (0.13, 0.095), 10)
    p.solid()


@fitting("top.plant", (0.34, 0.34, 0.34), "Small plant in a pot for the middle of a table", "tables", "fit:warm")
def _(p):
    with p.pin("paper"):
        p.lathe("primary", [(0.045, 0), (0.062, 0.085), (0.055, 0.085), (0.052, 0.070), (0, 0.070)], (0, 0), 10, sharp=0.5)
        p.lathe("accent", [(0.0535, 0.030), (0.0600, 0.056)], (0, 0), 10)
    with p.pin("leaf"):
        rosette(p, 12, ((7, 0.17, 0.034, 0.16, 0.12, "secondary", 1.15), (6, 0.13, 0.030, 0.23, 0.08, "primary", 1.0), (4, 0.07, 0.022, 0.25, 0.03, "accent", 0.9)), (0, 0, 0.065))
    p.solid()


@fitting("top.caddy", (0.26, 0.16, 0.22), "Holder with two sauces, salt and napkins", "tables", "fit:warm")
def _(p):
    p.cbox("dark", (-0.13, 0.13), (-0.075, 0.075), (0, 0.045), 0.02, 0.006, 1, 2.2)
    for x, slot in ((-0.085, "primary"), (-0.020, "accent")):
        with p.pin("pack:a"):
            bottle(p, x, 0.02, 0.040, slot, 0.17, 0.027)
    with p.pin("paper"):
        p.box("primary", (0.030, 0.115), (-0.005, 0.045), (0.040, 0.120), 0.004)
        p.lathe("primary", [(0.018, 0.040), (0.016, 0.085), (0, 0.092)], (0.07, -0.045), 8, sharp=0.5)
    p.solid()


@fitting("top.carafe", (0.32, 0.24, 0.26), "Carafe with two glasses", "tables", "fit:warm")
def _(p):
    with p.pin("wood"):
        p.lathe("primary", [(0.115, 0), (0.115, 0.012), (0, 0.012)], (-0.04, 0.0), 16, sharp=0.5)
    with p.pin("pack:a"):
        p.lathe("accent", [(0.045, 0.012), (0.056, 0.030), (0.052, 0.105), (0.022, 0.165), (0, 0.165)], (-0.04, 0.0), 12, sharp=0.6)
    with p.pin("lamp"):
        p.lathe("glass", [(0.022, 0.165), (0.021, 0.205), (0.032, 0.240)], (-0.04, 0.0), 12)
        for x, y in ((0.10, -0.05), (0.115, 0.06)):
            p.lathe("glass", [(0.022, 0), (0.030, 0.085)], (x, y), 10)
            p.lathe("trim", [(0.026, 0), (0.026, 0.008), (0, 0.008)], (x, y), 10)
    p.solid()
