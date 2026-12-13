import {
  G,
  TEXEL,
  hash01,
  type RoomTypeId,
} from "@sidereal/content/construction-grammar";
import {
  componentCatalogFrom,
  deckApproachZones,
  deriveInterior,
  planRectsOverlap,
  type DerivedInterior,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type { AuthoredStudyPiece } from "@sidereal/content/wayfarer-authored-study";
import type { DressedShip } from "@sidereal/sim/ship-dresser";
import {
  fittedObjectMatrix,
  type TemplateObjectInstance,
} from "./authored-template-objects";

// In the Wayfarer study the south wall pieces have identity rotation and the
// west wall pieces rotate clockwise by a quarter turn. Local +Y faces the room.
const art = {
  terminal: "walls.walls_qa_terminal",
  bay: "walls.walls_hall_screenbay",
  duct: "walls.walls_qa_duct",
  glyph: "walls.walls_qb_glyph",
  panel: "bridge.cockpit_side_panel",
  beacon: "bridge.wall_light_cyan_v",
  screen: "lounge.wall_screen_tall",
  poster: "lounge.poster_goodcrew",
  locker: "lounge.wall_locker_door",
  shelf: "lounge.shelf_unit",
  planet: "quarters.poster_planet",
  status: "quarters.wall_screen_small",
  hatch: "workrooms.wall_hatch_orange",
  lamp: "workrooms.wall_lamp_amber",
  reader: "workrooms.wall_shelf_screen",
};
const palettes: Record<RoomTypeId, (keyof typeof art)[]> = {
  bridge: ["panel", "screen", "terminal", "beacon", "bay"],
  cockpit: ["panel", "bay", "beacon", "status"],
  quarters: ["planet", "locker", "terminal", "glyph", "status"],
  lounge: ["poster", "planet", "shelf", "screen"],
  galley: ["reader", "shelf", "hatch", "lamp"],
  medbay: ["screen", "reader", "beacon", "locker"],
  hydro: ["reader", "lamp", "duct", "terminal"],
  engineering: ["terminal", "duct", "hatch", "lamp"],
  cargo: ["hatch", "bay", "lamp", "locker"],
  workshop: ["reader", "terminal", "hatch", "duct"],
  armory: ["locker", "status", "hatch", "terminal"],
  corridor: ["screen", "glyph", "beacon", "bay", "lamp"],
  airlock: ["terminal", "hatch", "lamp", "status"],
};
type Rect = [number, number, number, number];
const normals = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const;
type Slot = {
  room: string;
  type: RoomTypeId;
  turn: number;
  x: number;
  y: number;
  inset: number;
  width: number;
  depth: number;
  key: string;
  rank: number;
  seed: number;
};

/** Presentation-only wall props for one projected draft deck. Bound both mesh cost and
 * the number of collision probes even when the draft is crowded or incomplete. */
export function orbitalWalls(
  doc: ShipPrefabDocumentV1,
  dressed: DressedShip,
  pieces: ReadonlyMap<string, AuthoredStudyPiece>,
  seed: number | ((room: string) => number | null),
  projected?: DerivedInterior,
  reserve?: (rect: Rect) => void,
): TemplateObjectInstance[] {
  if (doc.authoredGameplay || !doc.rooms.length || !pieces.size) return [];
  const rooms = new Map(
    doc.rooms.map((r) => [
      r.id,
      { type: r.type, seed: typeof seed === "number" ? seed : seed(r.id) },
    ]),
  );
  if (![...rooms.values()].some((r) => r.seed !== null)) return [];
  // Reuse the view's exact deck projection. Standalone wall studies may not have one.
  const interior =
    projected ??
    deriveInterior(
      doc,
      0,
      componentCatalogFrom(
        "preview",
        dressed.components.flatMap((c) =>
          c.placement.spec ? [c.placement.spec] : [],
        ),
      ),
    );
  const floors = new Map(
    interior.floors
      .filter((f) => !f.partial)
      .map((f) => [f.cell.join(), f.room]),
  );
  const blocked: Rect[] = deckApproachZones(
    interior.doors,
    interior.station?.at ?? null,
    () => true,
  ).map((z) => z.rect);
  for (const { a, b } of interior.doors)
    blocked.push([
      Math.min(a[0], b[0]) - 0.15,
      Math.min(a[1], b[1]) - 0.15,
      Math.max(a[0], b[0]) + 0.15,
      Math.max(a[1], b[1]) + 0.15,
    ]);
  for (const { placement: p } of dressed.components)
    if (p.mount.attach !== "top") blocked.push(p.rect);
  for (const {
    at: [x, y],
    size: [w, d],
  } of dressed.objects)
    blocked.push([x, y, x + w, y + d]);
  for (const button of doc.logic?.devices ?? [])
    if (button.kind === "button" && button.at) {
      const [x, y] = button.at;
      blocked.push([x - 0.8, y - 0.8, x + 0.8, y + 0.8]);
    }

  const candidates: Slot[] = [];
  for (const wall of [...interior.exteriorWalls, ...interior.partitions]) {
    if (wall.type !== "wall.full") continue;
    const { a, b } = wall;
    const x = (a[0] + b[0]) / 2,
      y = (a[1] + b[1]) / 2;
    const inset = wall.exterior
      ? G.deck.exteriorWallTexels * TEXEL
      : G.deck.partitionTexels *
        TEXEL *
        0.5 *
        (wall.variant === "reinforced" ? 1.5 : 1);
    for (const turn of a[0] === b[0] ? [0, 2] : [1, 3]) {
      const [nx, ny] = normals[turn];
      const cx = Math.floor(x + nx * 0.5),
        cy = Math.floor(y + ny * 0.5);
      const room = floors.get(`${cx},${cy}`);
      if (!room || !wall.rooms.includes(room)) continue;
      const palette = rooms.get(room);
      if (!palette || palette.seed === null) continue;
      // Use narrow pieces at corners so they cannot run into the return wall.
      const straight = [-1, 1].every(
        (s) => floors.get(`${cx + s * ny},${cy + s * nx}`) === room,
      );
      const key = `wall:${room}:${x},${y}:${turn}`;
      candidates.push({
        room,
        type: palette.type,
        seed: palette.seed,
        x,
        y,
        turn,
        inset,
        width: straight ? 0.91 : 0.44,
        // Keep even reinforced partitions inside the same furniture setback.
        depth: Math.min(0.2, (wall.exterior ? 0.45 : 0.33) - inset),
        key,
        rank: hash01("wall", palette.seed, key),
      });
    }
  }
  // Round-robin within each group. Resolve saved layouts first so a shuffled
  // automatic room cannot consume a locked room's remaining triangle budget.
  const locked = new Set(
    doc.rooms
      .filter((r) => typeof r.dressingSeed === "number")
      .map((r) => r.id),
  );
  candidates.sort((a, b) => a.rank - b.rank);
  const ordinals = new Map<string, number>();
  const ranked = candidates.map((slot) => {
    const index = ordinals.get(slot.room) ?? 0;
    ordinals.set(slot.room, index + 1);
    return { slot, index };
  });
  ranked.sort(
    (a, b) =>
      Number(locked.has(b.slot.room)) - Number(locked.has(a.slot.room)) ||
      a.index - b.index,
  );
  const out: TemplateObjectInstance[] = [];
  const used = new Map<string, string[]>();
  let triangles = 0;
  for (const { slot } of ranked.slice(0, 256)) {
    const { room, type, turn, x, y, width, depth, inset, key, rank } = slot;
    const previous = used.get(room) ?? [];
    if (
      previous.length >= Math.min(6, palettes[type].length) ||
      (previous.length > 1 && rank > 0.52)
    )
      continue;
    const [nx, ny] = normals[turn];
    const sx = x + nx * (inset + depth / 2),
      sy = y + ny * (inset + depth / 2);
    const w = (nx ? depth : width) / 2 + 0.025,
      h = (ny ? depth : width) / 2 + 0.025;
    const rect: Rect = [sx - w, sy - h, sx + w, sy + h];
    if (blocked.some((r) => planRectsOverlap(r, rect))) continue;
    const pool = palettes[type];
    const start =
      previous.length === 0 && type !== "corridor"
        ? 0
        : Math.floor(hash01(slot.seed, key, "piece") * pool.length);
    const choices = pool
      .map((_, i) =>
        pieces.get("prop.props_" + art[pool[(start + i) % pool.length]]),
      )
      .filter(
        (p): p is AuthoredStudyPiece => !!p && triangles + p.triangles <= 48000,
      );
    const piece = choices.find((p) => !previous.includes(p.id));
    if (!piece) continue;
    const size: [number, number] = nx ? [depth, width] : [width, depth];
    // Keep the crown free for the room sign even on the lower partition kit.
    const outside = inset === G.deck.exteriorWallTexels * TEXEL;
    const matrix = fittedObjectMatrix(
      piece,
      [x, y],
      size,
      outside ? 1 : 0.76,
      turn,
      0,
    );
    const actualDepth =
      (piece.boundsMax[1] - piece.boundsMin[1]) * matrix[2][2];
    const height = (piece.boundsMax[2] - piece.boundsMin[2]) * matrix[2][2];
    // Flush the back to the lining after fitting. Centre short readers near eye level.
    matrix[0][3] += nx * (inset + actualDepth / 2);
    matrix[1][3] += ny * (inset + actualDepth / 2);
    matrix[2][3] +=
      G.deck.floorTopTexels * TEXEL + (outside ? 0.86 : 0.74) - height / 2;
    out.push({
      object: key,
      piece: piece.id,
      role: "equipment",
      view: "deck",
      region: room,
      matrix,
    });
    previous.push(piece.id);
    used.set(room, previous);
    blocked.push(rect);
    reserve?.(rect);
    triangles += piece.triangles;
    if (out.length === 40) break;
  }
  return out;
}
