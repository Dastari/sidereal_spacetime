"""Paint tables. Faction colours are read from the ship themes, so a station matches its ships."""

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SHIP = (ROOT / "packages/content/src/ship-themes.ts").read_text()
FACTIONS = ("federation", "riftjack", "aurelian", "industrial", "crystalline", "security", "covert")
EMBLEM = dict(federation="planet", riftjack="skull", aurelian="crystal", industrial="gear", crystalline="crystal")


AMBER = (1.0, 0.40, 0.075)
# The lamps of public rooms and of the hull, by faction: colour and strength. Works rooms, docks and warnings are AMBER.
LAMPS = dict(
    federation=((0.70, 0.86, 1.0), 2.5),
    riftjack=((1.0, 0.235, 0.028), 3.2),
    aurelian=((1.0, 0.73, 0.50), 2.7),
    industrial=((1.0, 0.62, 0.17), 2.9),
    crystalline=((0.42, 1.0, 0.86), 2.4),
)


def lin(h):
    c = [int(h[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)


# Lamps of public rooms are cool white; a warm white plate under them does not turn grey.
WARM = (1.07, 0.975, 0.83)


# Mixed with grey, the navy of Orion Crest turns into a pale grey violet that none of its ships wear (#737).
# This is the navy of ship-structure-paint.ts, three quarters as light.
FRAMES = dict(federation=(0.0225, 0.0323, 0.1275))


def faction(name):
    if name in OWN:
        return OWN[name]
    block = re.search(r"\n  %s: theme\((.*?)\n  \)," % name, SHIP, re.S)[1]
    vec = lambda k: tuple(float(v) for v in re.search(r"\b%s: \[([^\]]+)\]" % k, block)[1].split(","))
    num = lambda k: float(re.search(r"\b%s: ([\d.]+)" % k, block)[1])
    out = {k: vec(k) for k in ("primary", "secondary", "accent", "trim", "metal", "dark", "glass")}
    # A station wears the colours of its ships. Wall plates keep their hue but stay calm, so that people, signs
    # and goods stand out; frames are darker than on a ship; stripe, trim and light line are the strongest colours.
    grey = lambda c: 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
    blend = lambda c, to, k: tuple(a * (1 - k) + b * k for a, b in zip(c, to))
    vivid = lambda c, k: tuple(max(0.0, min(1.0, grey(c) + (v - grey(c)) * k)) for v in c)
    out["secondary"] = vivid(blend(out["secondary"], (0.026, 0.026, 0.027), 0.35), 1.25)
    out["secondary"] = FRAMES.get(name, out["secondary"])
    out["dark"] = blend(out["dark"], (0.006, 0.006, 0.006), 0.45)
    out["metal"] = blend(out["metal"], (grey(out["metal"]),) * 3, 0.40)
    out["primary"] = tuple(a * b for a, b in zip(blend(out["primary"], (grey(out["primary"]),) * 3, 0.10), WARM))
    out["accent"], out["trim"] = vivid(out["accent"], 1.25), vivid(out["trim"], 1.2)
    # emit_a is the faction's own light line, emit_b its lamps.
    out["emit_a"], (out["emit_b"], lamp) = vec("emitA"), LAMPS[name]
    out["strength"] = dict(emit_a=num("emitAStrength") * 0.20, emit_b=lamp)
    return out


# How light the wall plates are, against the ship's paint: public rooms are never dark, works rooms always darker.
PLATE = dict(public=dict(riftjack=2.0, covert=1.6), works=dict(federation=0.86, riftjack=1.10, aurelian=0.86, industrial=0.92, crystalline=0.78, security=0.62, covert=0.85))

# The light in works rooms is weak: frames and stripe are lighter paint there and look as strong as elsewhere.
LIFT = {name: dict(secondary=1.9, accent=1.5) for name in ("federation", "riftjack", "aurelian", "industrial", "crystalline")}


def works(paint, name):
    """The same faction in a works room: darker plates under amber lamps."""
    factor = {"primary": PLATE["works"][name], **LIFT.get(name, {})}
    return {**paint, **{slot: tuple(min(1.0, v * k) for v in paint[slot]) for slot, k in factor.items()},
            "emit_b": AMBER, "strength": {**paint["strength"], "emit_b": 3.2}}


def public(paint, name):
    return {**paint, "primary": tuple(v * PLATE["public"].get(name, 1) for v in paint["primary"])}


AREAS = {"A": "#4aa8ff", "F": "#ffb02e", "M": "#ff4fb8", "S": "#2fd6c3", "P": "#ff5a4a", "C": "#e9d8a6",
         "W": "#b9896a", "H": "#49d17d", "0": "#c9d6e8", "ok": "#49d17d"}


def table(primary, secondary, accent, trim, metal, dark, emit_a, emit_b, a=3.0, b=3.0, glass="#7fd0ff"):
    keys = ("primary", "secondary", "accent", "trim", "metal", "dark", "emit_a", "emit_b", "glass")
    out = dict(zip(keys, map(lin, (primary, secondary, accent, trim, metal, dark, emit_a, emit_b, glass))))
    out["strength"] = dict(emit_a=a, emit_b=b)
    return out


# Factions whose station colours were chosen by themselves, not read from their ships.
# The Common Watch (owner-approved 2026-12-23): near-white plates, navy frames, cool white lines, amber lamps.
OWN = dict(security=table("#d5dae2", "#182033", "#1d2436", "#5b6880", "#8d97a6", "#080a10", "#cfe0ff", "#ffffff", 1.5, 3.2, "#3f536f"))
OWN["security"]["emit_b"] = AMBER
# Carbon (owner-approved 2026-12-23): dark grey, tone on tone, plates one step lighter than on its ships; faint grey-blue lines, low orange lamps.
OWN["covert"] = table("#4a4f59", "#1c1f24", "#3a3335", "#545b69", "#757c86", "#0b0c0f", "#8fa3b5", "#c0793c", 1.0, 2.6, "#101317")

FIXED = {
    **{f"sign:{k}": table("#eef3fb", "#10151f", c, "#c9d6e8", "#9aa3b5", "#05080f", c, "#ffffff", 0.85, 1.1) for k, c in AREAS.items()},
    "neon:red": table("#ffffff", "#10151f", "#ff3b2a", "#888888", "#6b7280", "#05080f", "#ff2a1c", "#ffd9c8", 5.5, 3.5),
    "neon:amber": table("#ffffff", "#10151f", "#ff9a3c", "#888888", "#6b7280", "#05080f", "#ff8420", "#fff0d0", 4.2, 3.0),
    "livery:arms": table("#d8dae2", "#2a2f3c", "#e8a420", "#7b8397", "#a9b0bf", "#0a0d14", "#ffb14c", "#dcecff", 3.0, 3.2),
    "livery:noodle": table("#e2b27a", "#5a2d22", "#a63420", "#7a4327", "#b9bcc6", "#1a0d0b", "#ffb347", "#ffb45e", 2.6, 2.6),
    "livery:brew": table("#e8dccb", "#3a2620", "#3fae6a", "#7a4a2b", "#9aa0ad", "#140d0b", "#4fc3e8", "#ff9a3c", 2.0, 2.0),
    "nature": table("#4f9a35", "#2c6e33", "#86bd3f", "#5b3a27", "#777777", "#1d130d", "#ff7fc0", "#ffffff", 0.5, 1.0),
    "nature:pink": table("#4f9a35", "#2c6e33", "#86bd3f", "#5b3a27", "#777777", "#1d130d", "#ff6fb8", "#ffffff", 0.7, 1.0),
    "cargo:amber": table("#c9851b", "#2b3040", "#20242f", "#20242f", "#8d94a6", "#0b0e16", "#57d2ff", "#7dffae", 2.0, 2.0),
    "cargo:dark": table("#3a4256", "#1b2030", "#e8a420", "#e8a420", "#8d94a6", "#0b0e16", "#57d2ff", "#ffb14c", 2.0, 2.0),
    "safety": table("#e9b21f", "#2a2f3c", "#f0b01c", "#0b0e16", "#a9b0bf", "#0b0e16", "#ffb14c", "#ffb14c", 2.0, 2.0),
    "fire": table("#e8e4dc", "#2a2f3c", "#c4201c", "#0b0e16", "#a9b0bf", "#0b0e16", "#ffb14c", "#ffb14c", 2.0, 2.0),
    "screen": table("#dfe9f7", "#1b2030", "#3f8cff", "#2a2f3c", "#8d94a6", "#05080f", "#2f8dff", "#dcecff", 2.2, 2.0),
    "cargo:white": table("#c6cad6", "#343a4c", "#a8242c", "#343a4c", "#8d94a6", "#0b0e16", "#57d2ff", "#7dffae", 2.0, 2.0),
    "cargo:red": table("#a3262f", "#343a4c", "#d9dce6", "#343a4c", "#8d94a6", "#0b0e16", "#57d2ff", "#7dffae", 2.0, 2.0),
    "cargo:blue": table("#2f5fa8", "#343a4c", "#d9dce6", "#343a4c", "#8d94a6", "#0b0e16", "#57d2ff", "#7dffae", 2.0, 2.0),
}

FIXED["safety"].update(emit_b=AMBER, strength=dict(emit_a=2.0, emit_b=3.2))
# The Sidereal medical mark (owner-approved 2026-12-23): lit mint, printed teal.
FIXED["medical"] = table("#e8e4dc", "#2a2f3c", "#1c7f72", "#0b0e16", "#a9b0bf", "#0b0e16", "#2ff0a4", "#2ff0a4", 1.5, 1.5)
# The checker band of the Common Watch on pale wall plates: primary and secondary are its two colours.
FIXED["checker"] = table("#f3f5f7", "#101728", "#101728", "#5b6880", "#8d97a6", "#080a10", "#cfe0ff", "#cfe0ff", 1.5, 1.5)
# The tractor beam as ships have it (packages/render/src/orbital-effects.ts).
FIXED["tractor"] = table("#e8e4dc", "#2a2f3c", "#19e9fd", "#0b0e16", "#a9b0bf", "#0b0e16", "#19e9fd", "#19e9fd", 2.6, 2.6, "#19e9fd")

# Halls and cabins as seen from space: warm light against the cool hull, the same behind every faction's glass.
FIXED["interior"] = table("#d2bb99", "#2b2c38", "#58a83a", "#a5523a", "#c9bda9", "#d8dde2", "#ffe0b4", "#ffbe72", 2.0, 2.6)

# roughness, metallic, coat: SURFACE_FINISHES in packages/render/src/molded-plastic.ts
FINISH = dict(primary=(0.32, 0, 0.08), secondary=(0.38, 0, 0.08), accent=(0.27, 0, 0.08), trim=(0.38, 0, 0.08),
              metal=(0.34, 0.85, 0), dark=(0.38, 0, 0.08), glass=(0.05, 0, 0), emit_a=(0.4, 0, 0), emit_b=(0.4, 0, 0))
