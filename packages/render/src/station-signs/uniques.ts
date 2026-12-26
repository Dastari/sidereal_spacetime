import { publicFactionName } from "@sidereal/content/faction-emblems";
import { signTextWidth } from "@sidereal/content/station-sign-text";
import type { UniquesRack } from "@sidereal/sim/station-armoury";
import { FACTION_SIGNS } from "./faction-marks";
import { board, frontFacing } from "./overhead";
import { inside } from "./pages";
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
) {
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
    frontFacing(piece.rotationDeg),
    color,
    LEAN,
  );
  if (out.painter)
    return out.painter.paint(page, WIDTH_M, HEIGHT_M, color, {
      kind: "name",
      name: faction ? publicFactionName(faction) : "Reserved",
      emblem: sign ? `faction-${sign.emblem}` : undefined,
    });
  if (!faction || !sign) {
    const words = faction ? publicFactionName(faction) : "Reserved";
    page.text(words.toUpperCase(), 0, -0.07, 0.14, QUIET, {
      align: "center",
      layer: 1,
    });
    return;
  }
  const { left, right, half } = inside(WIDTH_M, HEIGHT_M),
    size = half * 2,
    x = left + half;
  page.mark("round", x, 0, size, size, color, 1);
  page.mark(`faction-${sign.emblem}`, x, 0, size * 0.86, size * 0.86, INK, 2);
  // Names of two words take two lines, so that they are all read from afar.
  const lines = publicFactionName(faction).toUpperCase().split(" "),
    apart = 0.035,
    start = x + half + 0.1,
    cap = Math.min(
      0.19,
      (size - apart * (lines.length - 1)) / lines.length,
      ...lines.map((line) => (right - start) / signTextWidth(line, 1, "label")),
    ),
    top = (cap * lines.length + apart * (lines.length - 1)) / 2;
  lines.forEach((line, i) =>
    page.text(line, start, top - cap - i * (cap + apart), cap, TEXT, {
      layer: 1,
    }),
  );
}
