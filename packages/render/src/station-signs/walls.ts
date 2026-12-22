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
/** Dark stencil print on the pale upper panels of a wall. */
export function wallPrint(
  out: SignQuads,
  print: WallPrint,
  floorZ: number,
  /** From the middle of the wall to the face it is printed on. */
  face: number,
) {
  const [fx, fy] = FACING_DIR[print.facing];
  const page = new SignPage(
    out,
    [print.at[0] - fx * face, print.at[1] - fy * face, floorZ + PRINT_Z],
    [fy, -fx, 0],
    [0, 0, 1],
  );
  const left = -print.width / 2;
  if (print.kind === "station") {
    const b = WALL_PRINT.badge;
    page.mark("badge", left + b / 2, 0, b, b, INK);
    page.text(print.name.toUpperCase(), left + b + 0.3, 0.02, 0.62, INK);
    page.mark("slashes", left + b + 0.95, -0.4, 1.3, 0.34, SLASH);
    return;
  }
  const code = print.code!;
  const width = signTextWidth(code, WALL_PRINT.code, "label");
  const mark = print.medical ? WALL_PRINT.mark : 0,
    before = mark && mark + WALL_PRINT.gap;
  const start = -(width + 1.9 + before) / 2 + before;
  if (mark)
    page.mark("medical", start - before + mark / 2, 0.26, mark, mark, TEAL);
  page.text(code, start, -0.32, WALL_PRINT.code, INK, { font: "stencil" });
  page.mark("slashes", start + width + 1.15, 0.26, 1.5, 0.8, SLASH);
  page.text(print.name.toUpperCase(), 0, -0.95, WALL_PRINT.name, INK, {
    align: "center",
  });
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
