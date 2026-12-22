"""Paint sets of the furnish pieces, on top of the kit's tables (station_kit/themes.py).

A placement picks one set for a whole piece. Faces that must keep their own colour in every faction
(leaves, wood, yellow marks, white case light) are pinned to a set of this list instead; the export
writes that as the row of the paint table, so nothing here costs a draw call."""

from forms import kit

themes = kit("themes")
table = themes.table

PAINTS = {
    **themes.FIXED,
    # Shop fitouts, named as in packages/content/src/station-shops.ts.
    "fit:warm": table("#d9c7a8", "#33231a", "#b8693a", "#6d4128", "#b0a69c", "#120b08", "#ffb45e", "#ff9430", 2.6, 3.0),
    "fit:bright": table("#dcdedd", "#3b4047", "#4fb36c", "#8f969e", "#a3a8ae", "#0d1013", "#e6f3ff", "#ffb050", 2.6, 2.6),
    "fit:dark": table("#8d9094", "#1d1f23", "#c8332a", "#50545b", "#888d94", "#070809", "#d6ecff", "#ff9430", 2.8, 3.2),
    "fit:workshop": table("#b9b4a6", "#2c2f33", "#e0a01e", "#5d6063", "#9a9c9d", "#0b0c0d", "#ffd9a0", "#ff9a30", 2.6, 3.0),
    "fit:clean": table("#d5d8d8", "#33383e", "#3d8fc4", "#8b98a3", "#a4acb2", "#0b0e11", "#d8f1ff", "#ffb050", 2.6, 2.4),
    # Pinned sets.
    "lamp": table("#eef3f6", "#30343a", "#49d17d", "#c9d6e8", "#9aa3b5", "#05080f", "#dcefff", "#ffffff", 3.0, 2.2),
    "signal": table("#eef3f6", "#30343a", "#49d17d", "#ff4a3a", "#9aa3b5", "#05080f", "#3dff8e", "#ff3a2a", 3.0, 3.0),
    "wood": table("#a4693d", "#5a3520", "#c98a55", "#7b4a2b", "#c47a45", "#1a0f09", "#ffb45e", "#ff9430", 2.0, 2.8),
    "leather": table("#23252a", "#15171a", "#8f2a24", "#6b3a26", "#aeb4bb", "#060708", "#ffb45e", "#ff9430", 2.0, 2.8),
    "paper": table("#e8e4d8", "#4a5058", "#b63a33", "#3a6ea8", "#a9afb8", "#15171b", "#dcefff", "#ffb050", 1.0, 1.0),
    "pack:a": table("#c93a2f", "#2f8f4e", "#e9b32b", "#2f6fb8", "#b9bfc6", "#1a1c20", "#dcefff", "#ffb050", 1.0, 1.0),
    "pack:b": table("#e27a2c", "#7a4aa8", "#e8e2d2", "#2aa39a", "#c98a55", "#1a1c20", "#dcefff", "#ffb050", 1.0, 1.0),
    "leaf": table("#4e9a35", "#2a6a31", "#8abf42", "#5b3a27", "#777777", "#1a120c", "#ff7fc0", "#ffffff", 0.5, 1.0),
    "leaf:dark": table("#2f7a46", "#1d5334", "#5fae5a", "#5b3a27", "#777777", "#1a120c", "#ffb347", "#ffffff", 0.5, 1.0),
    # The station's own medical mark is teal; there is no red cross anywhere.
    "medical": table("#dfe6e6", "#2f4a4c", "#1fb8a6", "#7fa6a8", "#aab6b8", "#0a1112", "#5fffe6", "#d8f5ff", 2.4, 2.4),
    # Armoury crates: one body, one set per category of the plan's `group`.
    "crate:weapon": table("#70767e", "#23262b", "#e0a01e", "#3a3f46", "#8d9299", "#090a0c", "#ffb14c", "#ff9430", 2.4, 2.8),
    "crate:legendary": table("#5b4a86", "#201a2e", "#e6b84a", "#3b2f5c", "#a08fc8", "#0a0810", "#c79bff", "#ffc45e", 2.8, 2.8),
    "crate:armour": table("#4c7a5c", "#1f2a24", "#d9dcd0", "#34503f", "#8d9992", "#080c0a", "#7dffae", "#ff9430", 2.4, 2.8),
    "crate:suit": table("#3f6ea6", "#1e2631", "#e8edf2", "#2c4a70", "#8d97a5", "#080a0e", "#6fd0ff", "#ff9430", 2.4, 2.8),
    "crate:tool": table("#c8851f", "#2b2720", "#22262c", "#7c5316", "#9a9488", "#0c0a07", "#ffd27a", "#ff9430", 2.4, 2.8),
    "crate:ammo": table("#a3372c", "#2b2220", "#e8dfc9", "#6b231c", "#9a8f8b", "#0c0807", "#ff8a6a", "#ff9430", 2.4, 2.8),
}
# Row 0 of the export means "the set of the placement"; the pinned sets follow in this order.
PINNED = ("lamp", "signal", "safety", "wood", "leather", "paper", "pack:a", "pack:b", "leaf", "leaf:dark", "medical", "screen",
          "cargo:dark", "cargo:white", "cargo:amber", "cargo:blue", "cargo:red")
