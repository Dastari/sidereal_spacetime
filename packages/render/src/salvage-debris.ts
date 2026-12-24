/** How a pile in space is put together from the shared broken pieces (#981): what was destroyed
 * says which pieces, how much of it says how many, and the id of the pile how they lie. So no two
 * look the same, and everybody sees the same one. */
import {
  DEBRIS_KINDS,
  type Debris,
  type DebrisKind,
} from "@sidereal/content/salvage-debris";

const PIECES: Record<DebrisKind, readonly string[]> = {
  hull: ["hull-a", "hull-b", "hull-e", "hull-c"],
  armour: ["armour-a", "armour-b"],
  glass: ["glass-a", "glass-b", "beam-b"],
  door: ["door-a", "door-b"],
  engine: ["engine-a", "engine-b", "pipe-a"],
  machine: ["machine-a", "machine-b", "cable-a"],
  gun: ["gun-a", "gun-b"],
  pipe: ["pipe-b", "pipe-a", "cable-a"],
};
const SMALL = ["hull-d", "beam-a", "chunk-a", "beam-b", "chunk-b", "cable-a"];
/** Up to so many kilograms; pieces, how many of them small, metres from the middle, size of the
 * first piece. */
const SIZES = [
  { kg: 20, pieces: 6, small: 3, radiusM: 0.6, first: 1 },
  { kg: 80, pieces: 10, small: 4, radiusM: 0.95, first: 1.3 },
  { kg: Infinity, pieces: 16, small: 6, radiusM: 1.45, first: 1.7 },
] as const;
export const MAX_PILE_TRIANGLES = 1500;
/** Triangles that the large pieces leave for the small ones. */
const KEEP_FOR_SMALL = 200;

export interface PlacedPiece {
  piece: string;
  at: [x: number, y: number, z: number];
  turn: [x: number, y: number, z: number];
  scale: number;
}

function dice(text: string) {
  let state = 2166136261;
  for (let i = 0; i < text.length; i++)
    state = Math.imul(state ^ text.charCodeAt(i), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function composeDebris(
  debris: Debris,
  id: string,
  triangles: (piece: string) => number,
): PlacedPiece[] {
  const roll = dice(id),
    found = DEBRIS_KINDS.filter((kind) => debris[kind]),
    kinds = found.length
      ? found.sort((a, b) => debris[b]! - debris[a]!)
      : (["hull"] as DebrisKind[]),
    kg = kinds.reduce((sum, kind) => sum + (debris[kind] ?? 0), 0),
    size = SIZES.find((s) => kg <= s.kg)!,
    share = (kind: DebrisKind, given: number) =>
      Math.sqrt(debris[kind] ?? 1) / (given + 1),
    given = new Map<DebrisKind, number>(),
    start = new Map(
      kinds.map((k) => [k, Math.floor(roll() * PIECES[k].length)]),
    ),
    small = Math.floor(roll() * SMALL.length),
    spin = roll() * Math.PI * 2;
  const placed: PlacedPiece[] = [];
  let left = MAX_PILE_TRIANGLES;
  for (let i = 0; i < size.pieces; i++) {
    const large = i < size.pieces - size.small;
    let piece = SMALL[(small + i) % SMALL.length]!;
    if (large) {
      // Everything once, the heaviest first, and then most often.
      const kind =
          kinds[given.size] ??
          kinds.reduce((best, k) =>
            share(k, given.get(k)!) > share(best, given.get(best)!) ? k : best,
          ),
        n = given.get(kind) ?? 0;
      given.set(kind, n + 1);
      piece = PIECES[kind][(start.get(kind)! + n) % PIECES[kind].length]!;
    }
    // Rather a small piece than none.
    if (large && triangles(piece) > left - KEEP_FOR_SMALL)
      piece = SMALL[(small + i) % SMALL.length]!;
    if (triangles(piece) > left) continue;
    left -= triangles(piece);
    // Evenly around the first one, flatter than wide.
    const up = 1 - (2 * (i + 0.5)) / size.pieces,
      around = spin + i * 2.399963 + roll() * 0.7,
      flat = Math.sqrt(1 - up * up),
      far = i ? size.radiusM * (0.6 + 0.4 * roll()) : 0;
    placed.push({
      piece,
      at: [
        Math.cos(around) * flat * far,
        up * far * 0.6,
        Math.sin(around) * flat * far,
      ],
      // The first shows its face to the camera above, only leaning.
      turn: i
        ? [roll() * 6.283, roll() * 6.283, roll() * 6.283]
        : [roll() * 0.9 - 0.45, roll() * 6.283, roll() * 0.9 - 0.45],
      scale: i ? (large ? 0.75 + 0.4 * roll() : 0.9) : size.first,
    });
  }
  return placed;
}
