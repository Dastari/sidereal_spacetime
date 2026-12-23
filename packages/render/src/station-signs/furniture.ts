import { signTextWidth } from "@sidereal/content/station-sign-text";
import type { StationFacing } from "@sidereal/content/station-wayfinding";
import { FACING_DIR } from "@sidereal/sim/station-floor-signs";
import type { FurnishTag } from "@sidereal/sim/station-furnish-signs";
import { SignPage, signColor, type SignQuads } from "./quads";

const PLATE = signColor("#14181d"),
  PALE = signColor("#e4e7ea");

/** A plate on furniture: drawn if the camera sees that side of the piece. */
export function furnishTag(
  out: SignQuads,
  tag: FurnishTag,
  floorZ: number,
  view: StationFacing,
) {
  const [vx, vy] = FACING_DIR[view];
  let [rx, ry] = [Math.cos(tag.turn), Math.sin(tag.turn)];
  // How far the line of text runs along the picture.
  const along = rx * vy - ry * vx;
  // On top of a table it is turned round for a camera on the other side.
  if (tag.flat && along < 0) [rx, ry] = [-rx, -ry];
  if ((tag.flat ? Math.abs(along) : along) < 0.8) return;
  const page = new SignPage(
    out,
    [tag.at[0], tag.at[1], floorZ + tag.at[2]],
    [rx, ry, 0],
    tag.flat ? [-ry, rx, 0] : [0, 0, 1],
  );
  const { width: w, height: h, text } = tag;
  page.plate(0, 0, w, h, Math.min(0.06, h / 4), PLATE);
  const cap = Math.min(h * 0.72, (w - 0.08) / signTextWidth(text, 1, "label"));
  page.text(text, 0, -cap / 2, cap, PALE, { align: "center" });
}
