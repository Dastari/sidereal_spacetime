/**
 * (#2969) What the parts of ships are made of: by the kind of model, then by the name of its paint. The colour is not
 * part of it. One list for every ship, so that the same thing is made of the same stuff wherever it stands.
 */
import type { SurfaceMaterialId } from "./surface-materials";

/** Rooms where people work on their feet have a deck with grips. Everywhere else the floor is smooth.
 * Owner, 2026-12-29: "Grip pattern only in corridors, holds and engine rooms". */
export const hasGrips = (room: string | null | undefined) =>
  /^(corridor|hall|cargo|hold|utility|engine|engineering|reactor|workshop|machinery|hangar|airlock)\b/i.test(
    (room ?? "").replace(/[_:-].*$/, ""),
  );

/** `family` is the kind of plastic or metal that the model's own material list names. */
export function shipSurface(
  piece: string,
  paint: string,
  family: string,
  room?: string | null,
): SurfaceMaterialId {
  const name = paint.replace(/[.~@].*$/, "");
  if (/^(leaf|leaf_light|soil|x_wr_kale|x_wr_stem|x_lounge_leaf)/.test(name))
    return "leaf";
  if (/sofa|chair|console\.navigation/.test(piece)) {
    if (/accent|335fa7|305a9d/.test(name)) return "hide";
    if (/^(cab_)?dark/.test(name)) return "rubber";
  }
  if (
    family === "fabric" ||
    (/bed|bunk/.test(piece) &&
      /^(fabric|x_quarters_(blue|matt)|med_(f7|15|0f|e9))/.test(name))
  )
    return "cloth";
  if (family === "metal") return "steel";
  if (name === "rubber") return "rubber";
  // Furniture of the cabins has the matt finish that is called rubber.
  if (family === "rubber") {
    const fixed = /^fix_(..)(..)(..)$/.exec(name);
    if (fixed) {
      const [r, g, b] = fixed.slice(1).map((x) => parseInt(x, 16)) as [
        number,
        number,
        number,
      ];
      if (g > r && g > b * 1.3) return "leaf";
      if (r > g * 1.3 && g > b * 1.2 && r < 180) return "board";
    }
    if (/^cab_accent/.test(name) && /bench|chair|seat|stool|bunk/.test(piece))
      return "hide";
    if (/^cab_metal/.test(name)) return "alloy";
    return /^cab_dark/.test(name) ? "polymer" : "powder";
  }
  if (piece.startsWith("floor.")) {
    if (name === "deck") return hasGrips(room) ? "deckplate" : "polymer";
    return name === "trim" && piece.startsWith("floor.grate")
      ? "steel"
      : "enamel";
  }
  if (/^(int|hull|native|unique|post|wall)\b/.test(piece)) return "enamel";
  if (/machine|fabricator|life-support|reactor|drive\./.test(piece)) {
    if (/^(dark|secondary|trim)$/.test(name)) return "casting";
    if (family === "plastic-colour") return "enamel";
  }
  if (family === "plastic-colour") return "gloss";
  if (family === "plastic-dark") return "polymer";
  return "shell";
}

/** The same for floors and walls that are built from layers (`packages/sim/src/structure`). */
export function structureSurface(
  part: string,
  slot: string,
  room?: string | null,
): SurfaceMaterialId {
  if (part === "wall.leaf") return "leaf";
  if (part === "floor.carpet") return "carpet";
  // As the plates of metal beside it: bright steel round every grate reads as white lines on the floor.
  if (part === "floor.grate") return "enamel";
  if (part === "floor.tile") return "gloss";
  if (part.startsWith("floor.")) {
    if (!/field|plate/.test(part)) return "polymer";
    // Plates of bare metal have their own small grips in the detail maps.
    if (slot === "metal") return "enamel";
    return hasGrips(room) ? "deckplate" : "polymer";
  }
  return /lamp/.test(part) ? "polymer" : "enamel";
}
