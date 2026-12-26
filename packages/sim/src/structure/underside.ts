/** The underside of a ship that stands on struts. People walk under it on a landing pad,
 * so it is no bare slab: belly plates on both sides of a coloured strip, with lamps
 * along it. All ships have the same, with few triangles. */
import { hash01 } from "@sidereal/content/construction-grammar";
import { type BuiltStructure, type Range, type StructureInput } from "./input";
import { areaOf, fillTiles, insetOutline, partsIn } from "./outline";
import { octagon, Pen } from "./pen";

/** The lower hull has a deeper keel along its edge, see `belly`: so far inside it ends,
 * texels. A narrow hull has nothing but keel. */
const KEEL = 28,
  /** How far a plate hangs below the hull. The struts reach as low. */
  LOW = 0.9,
  THICK = 1.4,
  HEAVY: [number, number] = [0.7, 0.8];

export function underside(
  out: BuiltStructure,
  { id, volumes, belly = 0 }: Pick<StructureInput, "id" | "volumes" | "belly">,
) {
  const main = volumes.find(({ rooms }) => rooms);
  if (!main || !belly) return;
  const [bottom] = main.z,
    foot = Math.round(bottom - belly * 0.82),
    pen = new Pen(out, "outside", { x: 0, y: 0, turn: 0 });
  for (const loop of insetOutline(main.outline, 10))
    // It stands a little lower than the lower hull round it. Flush with it, its edge
    // was a dotted line of light: one saw through the crack.
    pen.prism(
      "hull.keel",
      "plate",
      "secondary",
      "up",
      loop,
      [foot - 0.4, foot + 2],
      { skip: ">", skin: "deck" },
    );
  const ys = main.outline.map((p) => p[1]),
    [low, high] = [Math.min(...ys), Math.max(...ys)],
    // On a narrow hull the keels of both sides meet.
    deep = (high - low) * 8 < KEEL + 6,
    inner = deep ? [] : insetOutline(main.outline, KEEL + 1),
    // Tiles that lie half under the keel still carry a part of a plate.
    round = deep ? [] : insetOutline(main.outline, KEEL - 10),
    middle = Math.round(low + high) / 2,
    // The strip is one tile wide, or two where a ship has no middle row.
    half = middle % 1 ? 0.5 : 1,
    tiles = new Set<string>();
  for (const { x, y } of tilesIn(main.outline))
    if (
      partsIn(
        octagon([x * 16, x * 16 + 16], [y * 16, y * 16 + 16], 0),
        round,
      ).reduce((sum, part) => sum + Math.abs(areaOf(part)), 0) > 255
    )
      tiles.add(`${x},${y}`);
  const at = (k: string) => k.split(",").map(Number) as [number, number],
    beside = [...tiles].filter((k) => Math.abs(at(k)[1] + 0.5 - middle) > half),
    twin = ([x, y]: [number, number], d = 1) => `${x},${2 * middle - y - d}`,
    even = beside.filter((k) => at(k)[1] < middle && tiles.has(twin(at(k)))),
    odd = beside.filter((k) => !tiles.has(twin(at(k)))),
    fill = (some: readonly string[], seed: string) =>
      fillTiles(
        some,
        [
          [5, 3],
          [4, 3],
          [4, 2],
          [3, 2],
          [2, 2],
          [2, 1],
          [1, 2],
        ],
        seed,
      ).filter(({ w, d }) => w * d > 1),
    plate = (
      { x, y, w, d }: { x: number; y: number; w: number; d: number },
      dice: number,
    ) => {
      const [a, b, c, e] = [
        x * 16 + 1.5,
        (x + w) * 16 - 1.5,
        y * 16 + 1.5,
        (y + d) * 16 - 1.5,
      ];
      for (const shape of partsIn(octagon([a, b], [c, e], 0), inner)) {
        const [us, vs] = [shape.map((p) => p[0]), shape.map((p) => p[1])];
        // No splinters beside the keel.
        if (
          Math.max(...us) - Math.min(...us) < 12 ||
          Math.max(...vs) - Math.min(...vs) < 12
        )
          continue;
        pen.prism(
          "hull.plate",
          "plate",
          dice < 0.5 ? "primary" : "secondary",
          "up",
          shape,
          [foot - (dice < 0.7 ? THICK : LOW), foot],
          {
            skip: ">",
            soft: HEAVY,
            skin: w * d >= 4 && dice > 0.8 ? "vent" : "plate",
            shade: 1 + (hash01(id, "belly", x, y) - 0.5) * 0.24,
            box: [a, c, b, e],
          },
        );
      }
    };
  for (const rect of fill(even, `${id}:belly`)) {
    const dice = hash01(id, "underside", rect.x, rect.y);
    plate(rect, dice);
    plate({ ...rect, y: 2 * middle - rect.y - rect.d }, dice);
  }
  for (const rect of fill(odd, `${id}:belly:odd`))
    plate(rect, hash01(id, "underside", rect.x, rect.y));
  // The strip, from stern to bow, in runs between what the hull leaves out.
  const m = middle * 16,
    slab = insetOutline(main.outline, 10),
    // Between the keels, or on them where they meet.
    fits = ([a, b]: Range, wide: number) =>
      partsIn(
        octagon([a, b], [m - wide, m + wide], 0),
        deep ? slab : inner,
      ).reduce((sum, part) => sum + Math.abs(areaOf(part)), 0) >
      (b - a) * wide * 2 - 1,
    xs = main.outline.map((p) => p[0]),
    last = Math.ceil(Math.max(...xs)),
    whole = (x: number) => fits([x * 16, x * 16 + 16], 4);
  for (let x = Math.floor(Math.min(...xs)); x < last; x++) {
    let n = 0;
    while (x + n < last && whole(x + n)) n++;
    if (n >= 2)
      strip(
        pen,
        [x * 16 + 4, (x + n) * 16 - 4],
        m,
        deep ? bottom - belly : foot,
        fits,
      );
    x += n;
  }
}
function strip(
  pen: Pen,
  [from, to]: Range,
  m: number,
  foot: number,
  fits: (along: Range, wide: number) => boolean,
) {
  pen.box(
    "hull.trim",
    "plate",
    "accent",
    "up",
    [from, to],
    [m - 3, m + 3],
    [foot - THICK, foot],
    { skip: ">", soft: HEAVY, skin: "plain" },
  );
  // A pair of lamps about every four metres shows the lane to whoever lands it.
  const n = Math.max(1, Math.round((to - from) / 64));
  for (let k = 0; k < n; k++) {
    const u = from + ((to - from) * (k + 0.5)) / n,
      along: Range = [u - 6, u + 6];
    if (!fits(along, 6.5)) continue;
    for (const v of lanes(m))
      pen.box(
        "hull.line",
        "light",
        "emit_a",
        "up",
        along,
        v,
        [foot - 0.9, foot - 0.4],
        { skip: ">" },
      );
  }
}
const lanes = (m: number): Range[] => [
  [m - 6.4, m - 4.8],
  [m + 4.8, m + 6.4],
];
function* tilesIn(outline: readonly (readonly [number, number])[]) {
  const [xs, ys] = [outline.map((p) => p[0]), outline.map((p) => p[1])];
  for (let x = Math.floor(Math.min(...xs)); x < Math.max(...xs); x++)
    for (let y = Math.floor(Math.min(...ys)); y < Math.max(...ys); y++)
      yield { x, y };
}
