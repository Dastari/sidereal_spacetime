import { BAY, type StationLayout, type StationPart } from "./station-layout";

// Occupied plan rectangles in the authoring frame (x, y, width, depth).
// Station sockets start at a corner. The four reused ship props pivot at
// their centres. Keep open passages below the store and scanner headers.
type Rect = readonly [number, number, number, number];
const edge: Rect = [0.2, -0.2, 3.6, 0.4];
const post: Rect = [-0.2, -0.2, 0.4, 0.4];
const footprints: Record<StationPart, readonly Rect[]> = {
  // Conservative reservation includes the gap between the plinth and seating.
  orbit: [[0, 0, 3.5, 3.5]],
  dais: [[-1.6, -1.6, 3.2, 3.2]],
  globe: [],
  soffit: [],
  crown: [],
  board: [[0, 0, 4, 0.5]],
  stanchion: [[0, 0, 1, 1]],
  facade: [],
  plating: [],
  intake: [],
  bumper: [],
  jetway: [],
  shutter: [],
  beacon: [],
  vault: [],
  vaultEnd: [],
  floor: [],
  quadrant: [],
  arc: [],
  wall: [edge],
  window: [edge],
  rail: [edge],
  post: [post],
  newel: [post],
  stair: [[0.2, 0, 3.6, 8]],
  check: [
    [0.38, 0.17, 0.58, 3.65],
    [3.04, 0.17, 0.58, 3.65],
  ],
  // The jambs fill a standard post-to-post socket. Moving leaves are
  // checked separately against open fraction in the visitor simulation.
  door: [
    [0.2, 0, 0.36, 0.5],
    [3.44, 0, 0.36, 0.5],
  ],
  doorLeaf: [],
  store: [
    [0, 0, 0.4, 0.5],
    [3.6, 0, 0.4, 0.5],
  ],
  shop: [[0, 0, 4, 3]],
  case: [[0, 0, 2, 0.5]],
  locker: [[0, 0, 2, 0.5]],
  cubby: [[0, 0, 2, 0.5]],
  island: [[0, 0, 2, 1]],
  diner: [[0, 0, 4, 1]],
  bench: [[0, 0, 4, 1]],
  belt: [[0, 0, 4, 2]],
  rack: [[0, 0, 4, 2]],
  plant: [[-0.3, -0.25, 0.6, 0.5]],
  parcel: [[-0.3, -0.3, 0.6, 0.6]],
  console: [[-0.875, -0.375, 1.75, 0.75]],
  planter: [[-0.88, -0.31, 1.76, 0.62]],
  conduit: [],
  lantern: [],
  array: [],
  ridge: [],
  ramp: [],
  clamp: [],
  grille: [],
  hatch: [],
  railCap: [],
};

const STEP = 0.5;
const FLOOR = 1,
  BLOCKED = 2;
const cosine = [1, 0, -1, 0];
const sine = [0, 1, 0, -1];

/** Conservative standing area, not navigation reachability. Count only complete
 * half-metre floor tiles. Any obstruction touching the interior of a tile
 * excludes it once, regardless of placement order or stacked contents. */
export function stationWalkGrid(plan: StationLayout) {
  const width = plan.width / STEP,
    depth = plan.depth / STEP;
  const decks = {
    ground: new Uint8Array(width * depth),
    gallery: new Uint8Array(width * depth),
  };
  for (const { part, x, y, turn, layer, z } of plan.pieces) {
    if (layer === "roof" || z >= (layer === "gallery" ? BAY : 0) + 2) continue;
    const cells = decks[layer];
    const c = cosine[turn],
      s = sine[turn];
    function mark(u: number, v: number, w: number, h: number, flag: number) {
      const a = (x + c * u - s * v) / STEP,
        b = (y + s * u + c * v) / STEP;
      const right = a + (c * w - s * h) / STEP,
        top = b + (s * w + c * h) / STEP;
      const min = flag === FLOOR ? Math.ceil : Math.floor;
      const max = flag === FLOOR ? Math.floor : Math.ceil;
      const x0 = Math.max(0, min(Math.min(a, right))),
        x1 = Math.min(width, max(Math.max(a, right)));
      const y0 = Math.max(0, min(Math.min(b, top))),
        y1 = Math.min(depth, max(Math.max(b, top)));
      for (let j = y0; j < y1; j++)
        for (let i = x0; i < x1; i++) cells[j * width + i] |= flag;
    }
    if (part === "floor") mark(0, 0, BAY, BAY, FLOOR);
    else if (part === "quadrant" || part === "arc") {
      // The 16 straight chords of the Blender corner lie slightly inside
      // the nominal radius. Test the outermost vertex of each candidate.
      const floor = part === "quadrant";
      const radius = (2 * BAY - (floor ? 0 : 0.2)) * Math.cos(Math.PI / 64);
      for (let u = STEP; u <= 2 * BAY; u += STEP)
        for (let v = STEP; v <= 2 * BAY; v += STEP) {
          const inside = u * u + v * v <= radius * radius;
          if (inside === floor)
            mark(u - STEP, v - STEP, STEP, STEP, floor ? FLOOR : BLOCKED);
        }
    } else {
      for (const bounds of footprints[part]) mark(...bounds, BLOCKED);
    }
  }
  return { ...decks, width, depth };
}

export function stationSpace(plan: StationLayout) {
  const decks = stationWalkGrid(plan);
  function measure(cells: Uint8Array) {
    let totalM2 = 0,
      clearM2 = 0;
    for (const cell of cells) {
      if (cell & FLOOR) totalM2 += STEP * STEP;
      if (cell === FLOOR) clearM2 += STEP * STEP;
    }
    return { totalM2, clearM2 };
  }
  return { ground: measure(decks.ground), gallery: measure(decks.gallery) };
}
