import { signTextWidth } from "@sidereal/content/station-sign-text";
import type { FurnishTag } from "@sidereal/sim/station-furnish-signs";
import { SignPage, signColor, type SignQuads } from "./quads";

const PLATE = signColor("#14181d"),
  PALE = signColor("#e4e7ea");

/** A plate on furniture. */
export function furnishTag(out: SignQuads, tag: FurnishTag, floorZ: number) {
  const [rx, ry] = [Math.cos(tag.turn), Math.sin(tag.turn)];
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
