import { MEDICAL_MARK } from "./station-medical-mark";
/**
 * Letters and pictures as bent glass tubes: a few strokes each, on a grid 6
 * high, y up. Corners are rounded by `neonStrokes`, the way a tube is bent.
 */
export type Stroke = readonly (readonly [x: number, y: number])[];
interface Glyph {
  width: number;
  strokes: Stroke[];
}
/** "x,y x,y; x,y x,y": strokes parted by semicolons. */
const g = (width: number, path: string): Glyph => ({
  width,
  strokes: path.split(";").map((s) =>
    s
      .trim()
      .split(" ")
      .map((p) => p.split(",").map(Number) as [number, number]),
  ),
});
const LETTERS: Record<string, Glyph> = {
  A: g(4, "0,0 0,4 2,6 4,4 4,0; 0.5,2.2 3.5,2.2"),
  B: g(4, "2.6,3.2 0,3.2 0,6 3.6,6 3.6,3.4; 0,2.6 0,0 4,0 4,3 2.6,3"),
  C: g(4, "4,4.8 4,6 0,6 0,0 4,0 4,1.2"),
  D: g(4, "0,0 0,6 2.6,6 4,4.6 4,1.4 2.6,0 0.5,0"),
  E: g(3.6, "3.6,6 0,6 0,0 3.6,0; 0.5,3 3,3"),
  F: g(3.6, "3.6,6 0,6 0,0; 0.5,3 3,3"),
  G: g(4, "4,4.8 4,6 0,6 0,0 4,0 4,2.8 2.2,2.8"),
  H: g(4, "0,0 0,6; 4,0 4,6; 0.5,3 3.5,3"),
  I: g(0, "0,0 0,6"),
  J: g(3.4, "3.4,6 3.4,0 0,0 0,1.6"),
  K: g(3.8, "0,0 0,6; 3.8,6 0.6,3 3.8,0"),
  L: g(3.4, "0,6 0,0 3.4,0"),
  M: g(4.8, "0,0 0,6 2.4,2.6 4.8,6 4.8,0"),
  N: g(4, "0,0 0,6 4,0 4,6"),
  O: g(4.2, "2.1,6 0,6 0,0 4.2,0 4.2,6 2.1,6"),
  P: g(3.8, "0,0 0,6 3.8,6 3.8,2.6 0.5,2.6"),
  Q: g(4.2, "2.1,6 0,6 0,0 4.2,0 4.2,6 2.1,6; 2.8,1.4 4.6,-0.5"),
  R: g(3.8, "0,0 0,6 3.8,6 3.8,2.8 0.5,2.8; 2,2.4 3.8,0"),
  S: g(3.8, "3.8,4.9 3.8,6 0,6 0,3.1 3.8,3.1 3.8,0 0,0 0,1.1"),
  T: g(4, "0,6 4,6; 2,5.5 2,0"),
  U: g(4, "0,6 0,0 4,0 4,6"),
  V: g(4.2, "0,6 2.1,0 4.2,6"),
  W: g(5.4, "0,6 1.3,0 2.7,4.2 4.1,0 5.4,6"),
  X: g(4, "0,0 4,6; 0,6 1.8,3.3; 2.2,2.7 4,0"),
  Y: g(4, "0,6 2,3 4,6; 2,2.5 2,0"),
  Z: g(4, "0,6 4,6 0,0 4,0"),
  "0": g(3.8, "1.9,6 0,6 0,0 3.8,0 3.8,6 1.9,6"),
  "1": g(1.6, "0,4.8 1.6,6 1.6,0"),
  "2": g(3.8, "0,4.8 0,6 3.8,6 3.8,3.2 0,2.4 0,0 3.8,0"),
  "3": g(3.8, "0,6 3.8,6 3.8,0 0,0; 1.2,3.1 3.3,3.1"),
  "4": g(3.8, "3,0 3,6 0,1.8 3.8,1.8"),
  "5": g(3.8, "3.8,6 0,6 0,3.4 3.8,3.4 3.8,0 0,0"),
  "6": g(3.8, "3.8,6 0,6 0,0 3.8,0 3.8,3.2 0.5,3.2"),
  "7": g(3.8, "0,6 3.8,6 1.4,0"),
  "8": g(3.8, "1.9,6 0,6 0,3.1 3.8,3.1 3.8,6 1.9,6; 0,2.6 0,0 3.8,0 3.8,2.6"),
  "9": g(3.8, "0,0 3.8,0 3.8,6 0,6 0,2.8 3.3,2.8"),
  "&": g(4.6, "4.6,0 1,4.4 1,6 3,6 3,4.4 0,2 0,0 2.8,0 4.6,2.4"),
  "-": g(2, "0,3 2,3"),
  ".": g(0.3, "0,0 0.3,0"),
  "·": g(0.3, "0,3 0.3,3"),
  "'": g(0, "0,6 0,4.7"),
  "’": g(0, "0,6 0,4.7"),
  "!": g(0, "0,6 0,2; 0,0.3 0,0"),
  "+": g(3, "0,3 3,3; 1.5,4.5 1.5,3.4; 1.5,2.6 1.5,1.5"),
  "/": g(3, "0,0 3,6"),
  " ": { width: 1.6, strokes: [] },
};
/** Pictures, 10 wide and 9 high at most, all drawn for this station. */
const PICTURES: Record<string, Glyph> = {
  bowl: g(
    10,
    "0,4 10,4 8.4,0.6 6.6,0 3.4,0 1.6,0.6 0,4; 2.6,5 2.6,6.2 3.6,7 3.6,8.4; 5,5 5,6.2 6,7 6,8.4; 6.6,4.6 10,8.6; 7.8,4.6 10.8,7.8",
  ),
  glass: g(7, "0,8 7,8 3.5,4 0,8; 3.5,3.6 3.5,0.3; 1.4,0 5.6,0; 4.4,6.4 6.6,9"),
  // The outline of the owner's approved mark, see station-medical-mark.
  medical: g(
    9,
    MEDICAL_MARK.map((shape) =>
      [...shape, shape[0]]
        .map(([x, y]) => `${4.5 + 4.5 * x},${4.2 + 4.5 * y}`)
        .join(" "),
    ).join("; "),
  ),
  wrench: g(
    9,
    "6.2,8.6 5.2,7.4 5.2,5.6 0,1.4 0,0.4 1,0 5.8,4.6 7.6,4.6 8.8,5.8 9,7.4 7.2,6 6.4,6.8 7.6,8.6 6.2,8.6",
  ),
  helmet: g(
    8.4,
    "1.2,0 0,1.6 0,6 2,8.4 6.4,8.4 8.4,6 8.4,1.6 7.2,0 1.2,0; 1.6,3 1.6,5.8 6.8,5.8 6.8,3 5.6,2 2.8,2 1.6,3",
  ),
  pistol: g(
    10,
    "0,6.6 10,6.6 10,4.6 5.6,4.6 4.8,2.8 3.2,2.8 2.4,0 0,0 1,4.6 0,5.2 0,6.6; 6.6,5.6 9,5.6",
  ),
  ship: g(
    10,
    "5,9 3.4,6 3.4,3 0,0.8 0,0 3.4,0.8 6.6,0.8 10,0 10,0.8 6.6,3 6.6,6 5,9; 5,6.6 5,4.4",
  ),
  bag: g(
    8,
    "0.8,0 0,5.6 8,5.6 7.2,0 0.8,0; 2.2,4.6 2.2,7 3.2,8.4 4.8,8.4 5.8,7 5.8,4.6",
  ),
  // A rocket bell with its flame.
  engine: g(
    8,
    "2.6,9 5.4,9 5.4,6.8 7.4,3 0.6,3 2.6,6.8 2.6,9; 1.8,2 3,0.2 4,1.8 5,0.2 6.2,2",
  ),
  turret: g(
    10,
    "0,0 0.8,2 5.2,2 6,0 0,0; 1.2,2.6 1.2,5 2.4,6.2 4.4,6.2 5,5.6 5,2.6 1.2,2.6; 5.5,5.6 10,7.2; 5.5,3.8 10,5.4",
  ),
  // A spray can and its mist.
  paint: g(
    8.6,
    "0,0 0,5.4 0.9,6.4 3.7,6.4 4.6,5.4 4.6,0 0,0; 1.6,6.8 1.6,8 3,8 3,6.8; 4.6,7.6 6.2,7.6; 6,8.8 8.4,9; 6,6.4 8.4,6.2",
  ),
  shield: g(
    8,
    "4,9 8,7.6 8,4 6.8,1.8 4,0 1.2,1.8 0,4 0,7.6 4,9; 2,4.8 3.5,3.2 6.2,6.2",
  ),
  crate: g(
    9,
    "0,0.4 9,0.4 9,8 0,8 0,0.4; 0,5.6 9,5.6; 3.2,8 3.2,3.8 5.8,3.8 5.8,8",
  ),
  target: g(
    9,
    "4.5,8 1.6,8 1,7.4 1,1.6 1.6,1 7.4,1 8,1.6 8,7.4 7.4,8 4.5,8; 4.5,9 4.5,6; 4.5,3 4.5,0; 0,4.5 3,4.5; 6,4.5 9,4.5",
  ),
  bed: g(
    10,
    "0,7.6 0,0.6; 0,2 10,2; 10,0.6 10,4.4 4.4,4.4; 1.2,3 1.2,5.2 3.4,5.2 3.4,3",
  ),
  cup: g(
    9,
    "0.6,6 6.8,6 6.4,0.6 1,0.6 0.6,6; 6.8,5 8.8,5 8.8,2.4 6.6,2.4; 2.4,7 2.4,8.8; 4.8,7 4.8,8.8",
  ),
  tree: g(
    8,
    "4,9 6.6,7.8 8,5.4 7,3.2 4,2.6 1,3.2 0,5.4 1.4,7.8 4,9; 4,6 4,0; 2,0 6,0",
  ),
  book: g(
    10,
    "5,7.4 3.6,8.2 0,8.2 0,1.2 3.6,1.2 5,0.4 6.4,1.2 10,1.2 10,8.2 6.4,8.2 5,7.4; 5,6.8 5,1.4",
  ),
  gear: g(
    9,
    "4.5,7.4 2.4,6.6 1.6,4.5 2.4,2.4 4.5,1.6 6.6,2.4 7.4,4.5 6.6,6.6 4.5,7.4; 4.5,7.8 4.5,9; 4.5,1.2 4.5,0; 0,4.5 1.2,4.5; 7.8,4.5 9,4.5; 7,7 7.8,7.8; 2,2 1.2,1.2; 2,7 1.2,7.8; 7,2 7.8,1.2",
  ),
  recycle: g(
    9,
    "3,8.4 6,8.4 8,5; 8.6,7 8,5 6,5.4; 8.4,3.4 6.6,0.6 3.4,0.6; 4.8,2 3.4,0.6 4.8,-0.6; 2,0.8 0.4,3.6 2,6.6; 0.2,5.8 2,6.6 2.8,4.8",
  ),
  eye: g(
    10,
    "0,4.5 2.4,7.2 5,8 7.6,7.2 10,4.5 7.6,1.8 5,1 2.4,1.8 0,4.5; 5,6.2 3.4,6 3.4,3 6.6,3 6.6,6 5,6.2",
  ),
  people: g(
    9,
    "3,9 1.6,8.6 1.6,6 4.4,6 4.4,8.6 3,9; 0,0.4 0,4 1.2,5 4.8,5 6,4 6,0.4; 6,8.4 7.4,8.2 7.4,6 6,5.8; 7,4.8 9,3.8 9,0.4",
  ),
  info: g(4, "2,8.6 2,8.2; 0.8,5.6 2.2,5.6 2.2,0.8; 0.6,0.8 3.8,0.8"),
  case: g(
    9,
    "0,0.8 9,0.8 9,6.4 0,6.4 0,0.8; 3,6.8 3,8.6 6,8.6 6,6.8; 2.4,6 2.4,1.2; 6.6,6 6.6,1.2",
  ),
  key: g(9, "0.4,6.6 0.4,3 4,3 4,6.6 0.4,6.6; 4.4,4.8 9,4.8 9,2.8; 7,4.4 7,3"),
  drone: g(
    10,
    "3.4,6 6.6,6 6.6,3 3.4,3 3.4,6; 3.2,6.2 1.8,7.6; 6.8,6.2 8.2,7.6; 3.2,2.8 1.8,1.4; 6.8,2.8 8.2,1.4; 0,8 3.4,8; 6.6,8 10,8; 0,1 3.4,1; 6.6,1 10,1",
  ),
  belt: g(
    10,
    "1,3 9,3 10,1.8 9,0.6 1,0.6 0,1.8 1,3; 2.6,4 2.6,8 6.8,8 6.8,4 2.6,4; 3,1.8 3.2,1.8; 6.8,1.8 7,1.8",
  ),
  lift: g(
    8,
    "0,0 8,0 8,9 0,9 0,0; 2.2,5.4 4,7.4 5.8,5.4; 2.2,3.6 4,1.6 5.8,3.6",
  ),
  lock: g(
    8,
    "0.4,0.2 7.6,0.2 7.6,5 0.4,5 0.4,0.2; 2,5.4 2,8 3,9 5,9 6,8 6,5.4; 4,3.4 4,1.8",
  ),
  bolt: g(6, "4,9 0,4.2 2.6,4.2 1.6,0 6,5.2 3.2,5.2 4,9"),
};

export interface NeonStrokes {
  /** In units of letter height: the text runs from 0 to `width`. */
  width: number;
  /** Lowest and highest point of any tube. */
  low: number;
  high: number;
  strokes: { points: [number, number][]; part: "text" | "picture" }[];
}
/** Bends a stroke: each corner becomes an arc of the given radius. */
export function bendStroke(points: Stroke, radius: number, steps = 4) {
  const closed =
    points.length > 3 &&
    Math.hypot(
      points[0][0] - points.at(-1)![0],
      points[0][1] - points.at(-1)![1],
    ) < 1e-6;
  const out: [number, number][] = [];
  const n = closed ? points.length - 1 : points.length;
  for (let i = 0; i < n; i++) {
    const p = points[i];
    if (!closed && (i === 0 || i === n - 1)) {
      out.push([...p]);
      continue;
    }
    const a = points[(i - 1 + n) % n],
      b = points[(i + 1) % n];
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]),
      lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const r = Math.min(radius, la / 2, lb / 2);
    const from = [
        p[0] + ((a[0] - p[0]) / la) * r,
        p[1] + ((a[1] - p[1]) / la) * r,
      ],
      to = [p[0] + ((b[0] - p[0]) / lb) * r, p[1] + ((b[1] - p[1]) / lb) * r];
    for (let k = 0; k <= steps; k++) {
      const t = k / steps,
        u = 1 - t;
      out.push([
        u * u * from[0] + 2 * u * t * p[0] + t * t * to[0],
        u * u * from[1] + 2 * u * t * p[1] + t * t * to[1],
      ]);
    }
  }
  if (closed) out.push([...out[0]]);
  return out;
}

export const neonCharacters = Object.keys(LETTERS).join("");
export const neonPictures = Object.keys(PICTURES);
/** A picture's bent strokes in its own units, for signs that are printed. */
export const pictureStrokes = (name: string) => {
  const p = PICTURES[name];
  return (
    p && { width: p.width, strokes: p.strokes.map((s) => bendStroke(s, 0.8)) }
  );
};

/** Any shop name as bent tubes, with a picture in front when it has one. */
export function neonStrokes(text: string, picture?: string): NeonStrokes {
  const strokes: NeonStrokes["strokes"] = [];
  let pen = 0,
    low = 0,
    high = 1;
  if (picture) {
    const p = PICTURES[picture];
    if (!p) throw new Error(`No neon picture called "${picture}"`);
    const k = 1.35 / 9;
    for (const stroke of p.strokes) {
      const points = bendStroke(stroke, 0.8).map(([x, y]): [number, number] => [
        x * k,
        y * k - 0.17,
      ]);
      strokes.push({ points, part: "picture" });
    }
    pen = p.width * k + 0.42;
    low = -0.17;
    high = 1.18;
  }
  const chars = [...text.toUpperCase()];
  chars.forEach((char, i) => {
    const letter = LETTERS[char];
    if (!letter) throw new Error(`No neon letter "${char}" (in "${text}")`);
    for (const stroke of letter.strokes)
      strokes.push({
        points: bendStroke(stroke, 1).map(([x, y]): [number, number] => [
          pen + x / 6,
          y / 6,
        ]),
        part: "text",
      });
    pen += letter.width / 6 + (i < chars.length - 1 ? 0.3 : 0);
  });
  return { width: pen, low, high, strokes };
}
