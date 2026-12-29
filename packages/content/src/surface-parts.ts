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
