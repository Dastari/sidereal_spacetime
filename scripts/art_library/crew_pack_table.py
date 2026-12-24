"""Which crew pack is built from which shape, and its colours while nobody has chosen others."""
import crew_pack_shapes as shapes
from crew_pack_shapes import A, D, E, EB, M, P, S

NAVY, INK, WHITE, STEEL, RUBBER = "#33407f", "#232a55", "#f3eef8", "#aeb6cc", "#1d1e33"
ORANGE, GOLD, RED = "#ff8a1f", "#f5b32e", "#e0263f"
CYAN, BLUE, MINT, GREEN, VIOLET, AMBER, FIRE = "#27d3ff", "#2f9bff", "#2ff0a4", "#47ff6e", "#b24dff", "#ffb21f", "#ff3c0c"


def _pack(part, build, **palette):
    def hung(k):
        build(k)
        k.hang()

    return {"part": part, "build": hung, "palette": {M: STEEL, D: RUBBER, **palette}}


PACKS = {
    "field": _pack("back.field", shapes.field, **{P: "#edf4ff", S: "#304577", A: ORANGE, E: CYAN}),
    "engineer": _pack("back.engineer", shapes.engineer, **{P: NAVY, S: INK, A: ORANGE, E: BLUE, EB: AMBER}),
    "medic": _pack("back.medic", shapes.medic, **{P: WHITE, S: "#dcd6ea", A: RED, E: MINT, EB: MINT}),
    "pilot": _pack("back.pilot", shapes.pilot, **{P: NAVY, S: WHITE, A: ORANGE, E: BLUE}),
    "command": _pack("back.command", shapes.command, **{P: NAVY, S: WHITE, A: GOLD, E: CYAN}),
    "security": _pack("back.security", shapes.security, **{P: NAVY, S: INK, A: GOLD, E: BLUE, EB: "#ff2433"}),
    "salvage": _pack("back.salvage", shapes.salvage, **{P: NAVY, A: ORANGE, E: BLUE}),
    "scout": _pack("back.scout", shapes.scout, **{P: "#66803a", S: "#38502b", A: "#c79a4b", EB: GREEN}),
    "science": _pack("back.science", shapes.science, **{P: INK, S: NAVY, A: GOLD, E: CYAN, EB: VIOLET}),
    "mechanic": _pack("back.mechanic", shapes.mechanic, **{P: NAVY, S: INK, A: ORANGE, E: CYAN}),
    "t0": _pack("armor.back.t0", shapes.civilian, **{P: "#26387a", S: "#e9def2", A: GOLD, E: CYAN, EB: FIRE}),
    "t1": _pack("armor.back.t1", shapes.light, **{P: ORANGE, S: "#33305f", A: ORANGE, EB: "#ffd15a"}),
    "t2": _pack("armor.back.t2", shapes.expedition, **{P: WHITE, S: "#3a50dc", A: GOLD, EB: FIRE}),
    "t3": _pack("armor.back.t3", shapes.heavy, **{P: "#3b3456", S: "#6a5c92", A: "#e6d6ea", E: FIRE, EB: "#ff4a3a"}),
    "jetpack": _pack("back.eva_jetpack", shapes.jetpack, **{P: "#edf4ff", S: "#304577", A: ORANGE, M: "#cfddf8", D: "#171c36", E: CYAN, EB: ORANGE}),
}

FAMILIES = {P: "plastic", S: "plastic_dark", A: "plastic_colour", M: "metal", D: "plastic_dark"}
GLOW = 3.0
