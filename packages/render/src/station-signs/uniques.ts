import { publicFactionName } from "@sidereal/content/faction-emblems";
import { signTextScale } from "@sidereal/content/station-sign-text";
import type { StationFacing } from "@sidereal/content/station-wayfinding";
import type { UniquesRack } from "@sidereal/sim/station-armoury";
import { FACTION_SIGNS } from "./faction-marks";
import { board, boardFacings } from "./overhead";
import { signColor, type SignQuads } from "./quads";

const WIDTH_M = 1.88,
  HEIGHT_M = 0.4,
  /** Over the guns, no higher than the rack: a board on top would hide the row
   * behind it from the camera. */
  BOTTOM_M = 2.06,
  LEAN = Math.PI / 18,
  /** All of it stays in front of the rack's hood, which ends at 0.16 m. */
  OUT_M = 0.25;
const INK = signColor("#0b0e13"),
  TEXT = signColor("#f4f7fa"),
  QUIET = signColor("#8a949f");

/** Name and mark of the faction at the head of its rack in the armoury. */
export function uniquesSign(
  out: SignQuads,
  { piece, faction }: UniquesRack,
  floorZ: number,
  view: StationFacing,
) {
  if (!boardFacings(piece.rotationDeg, view).includes(view)) return;
  const turn = (piece.rotationDeg * Math.PI) / 180;
  const known = faction && FACTION_SIGNS[faction],
    sign = known?.secret ? undefined : known,
    color = sign ? signColor(sign.color) : QUIET;
  const page = board(
    out,
    [
      piece.at[0] + Math.sin(turn) * OUT_M,
      piece.at[1] - Math.cos(turn) * OUT_M,
    ],
    floorZ + BOTTOM_M,
    WIDTH_M,
    HEIGHT_M,
    view,
    color,
    LEAN,
  );
  if (!faction || !sign) {
    const words = faction ? publicFactionName(faction) : "Reserved";
    page.text(words.toUpperCase(), 0, -0.07, 0.14, QUIET, {
      align: "center",
      layer: 1,
    });
    return;
  }
  const size = HEIGHT_M - 0.1,
    x = -WIDTH_M / 2 + 0.09 + size / 2;
  page.mark("round", x, 0, size, size, color, 1);
  page.mark(`faction-${sign.emblem}`, x, 0, size * 0.86, size * 0.86, INK, 2);
  // Names of two words take two lines, so that they are all read from afar.
  const lines = publicFactionName(faction).toUpperCase().split(" "),
    cap = lines.length > 1 ? 0.125 : 0.19,
    left = x + size / 2 + 0.1,
    space = WIDTH_M / 2 - 0.1 - left;
  const scale = Math.min(
    ...lines.map(
      (line) => signTextScale(line, cap, "label", space, 0.5) ?? 0.5,
    ),
  );
  lines.forEach((line, i) =>
    page.text(
      line,
      left,
      ((lines.length - 1) / 2 - i) * 0.17 - (cap * scale) / 2,
      cap * scale,
      TEXT,
      { layer: 1 },
    ),
  );
}
