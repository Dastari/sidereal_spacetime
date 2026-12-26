import { MEDICAL_TEAL } from "@sidereal/content/station-medical-mark";
import { signTextWidth } from "@sidereal/content/station-sign-text";
import { FACING_DIR } from "@sidereal/sim/station-floor-signs";
import {
  WALL_PRINT,
  type RoofPrint,
  type WallPrint,
} from "@sidereal/sim/station-wall-signs";
import { SignPage, signColor, type SignQuads } from "./quads";

const INK = signColor("#14181d"),
  SLASH = signColor("#c8403a"),
  PALE = signColor("#e4e7ea"),
  TEAL = signColor(MEDICAL_TEAL);

/** Middle of the plain part of a wall panel, 1.4 to 3.2 m above the floor. */
const PRINT_Z = 2.37;
/** The same above a checker band, which ends at 2.12 m, or above shelves. The plate
 * ends at 3.35 m, and the letters keep off its edge. */
const HIGH_PRINT_Z = 2.77;
/** Dark stencil print on the pale upper panels of a wall. */
export function wallPrint(
  out: SignQuads,
  print: WallPrint,
  floorZ: number,
  /** From the middle of the wall to the face it is printed on. */
  face: number,
  /** The wall has a checker band: the print stands above it, a size smaller. */
  band = false,
) {
  const [fx, fy] = FACING_DIR[print.facing];
  const high = band || print.high;
  const k = high ? WALL_PRINT.high : 1;
  const page = new SignPage(
    out,
    [
      print.at[0] - fx * face,
      print.at[1] - fy * face,
      floorZ + (high ? HIGH_PRINT_Z : PRINT_Z),
    ],
    [fy, -fx, 0],
    [0, 0, 1],
  );
  const left = (-print.width / 2) * k;
  if (print.kind === "station") {
    const b = WALL_PRINT.badge * k;
    page.mark("badge", left + b / 2, 0, b, b, INK);
    page.text(
      print.name.toUpperCase(),
      left + b + 0.3 * k,
      0.02 * k,
      0.62 * k,
      INK,
    );
    page.mark(
      "slashes",
      left + b + 0.95 * k,
      -0.4 * k,
      1.3 * k,
      0.34 * k,
      SLASH,
    );
    return;
  }
  const code = print.code!;
  const cap = WALL_PRINT.code * k,
    width = signTextWidth(code, cap, "label");
  const mark = print.medical ? WALL_PRINT.mark * k : 0,
    before = mark && mark + WALL_PRINT.gap * k;
  const start = -(width + 1.9 * k + before) / 2 + before;
  if (mark)
    page.mark("medical", start - before + mark / 2, 0.26 * k, mark, mark, TEAL);
  page.text(code, start, -0.32 * k, cap, INK, { font: "stencil" });
  page.mark(
    "slashes",
    start + width + 1.15 * k,
    0.26 * k,
    1.5 * k,
    0.8 * k,
    SLASH,
  );
  if (!print.bare)
    page.text(
      print.name.toUpperCase(),
      0,
      -0.95 * k,
      WALL_PRINT.name * k,
      INK,
      { align: "center" },
    );
}

/** Hangar numbers and the station's name, pale on the dark roof plates. */
export function roofPrint(out: SignQuads, print: RoofPrint, z: number) {
  const page = new SignPage(
    out,
    [print.at[0], print.at[1], z],
    [1, 0, 0],
    [0, 1, 0],
  );
  const { cap, width } = print;
  if (print.kind === "name") {
    page.mark("badge", -width / 2 + cap * 0.6, 0, cap * 1.15, cap * 1.15, PALE);
    page.text(print.text, width / 2, -cap / 2, cap, PALE, {
      align: "right",
      font: "stencil",
    });
    return;
  }
  page.text(print.text, 0, -cap / 2, cap, PALE, {
    align: "center",
    font: "stencil",
  });
  page.mark("slashes", 0, -cap * 0.68, cap * 0.7, cap * 0.16, SLASH);
}
