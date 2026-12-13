import {
  G,
  TEXEL,
  hash01,
  type RoomTypeId,
} from "@sidereal/content/construction-grammar";
import {
  deckApproachZones,
  planRectsOverlap,
  resolveRoomDressingSeed,
  type DerivedInterior,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type { AuthoredStudyPiece } from "@sidereal/content/wayfarer-authored-study";
import type { DressedShip } from "@sidereal/sim/ship-dresser";
import {
  fittedObjectMatrix,
  TEMPLATE_OBJECT_PIECES,
  authoredInteriorComponentPiece,
  type TemplateObjectInstance,
} from "./authored-template-objects";
import { orbitalWalls } from "./orbital-walls";

type Rect = [number, number, number, number];
type Point = [number, number];
const floor = G.deck.floorTopTexels * TEXEL;
// Place the piece that explains the room first. Repeated entries are intentional
// pairs (for example two watch stations flanking the helm).
const furniture: Partial<Record<RoomTypeId, string[]>> = {
  bridge: [
    "bridge.wall_console_low",
    "bridge.wall_console_low",
    "bridge.wall_console",
    "workrooms.utility_console",
    "bridge.screen_box",
    "workrooms.utility_console",
  ],
  cockpit: ["bridge.wall_console_low", "workrooms.utility_console"],
  lounge: [
    "lounge.sofa_l",
    "lounge.coffee_table",
    "lounge.plant_tall",
    "lounge.fridge_cabinet",
    "lounge.plant_tall",
    "workrooms.planter_row",
  ],
  galley: [
    "workrooms.galley_floor_unit",
    "lounge.fridge_cabinet",
    "workrooms.planter_row",
    "lounge.coffee_table",
  ],
  medbay: [
    "quarters.bed_single",
    "quarters.side_table_plant",
    "workrooms.utility_console",
  ],
  quarters: [
    "quarters.bunk_bed",
    "quarters.desk_set",
    "quarters.side_table_plant",
    "quarters.locker_lit",
  ],
  workshop: [
    "workrooms.workbench",
    "workrooms.machine_yellow",
    "workrooms.fabricator",
    "workrooms.parts_chest",
  ],
  cargo: [
    "workrooms.crate_yellow",
    "workrooms.cargo_rack",
    "workrooms.crate_white_blue",
    "workrooms.parts_chest",
  ],
  engineering: [
    "workrooms.machine_yellow",
    "workrooms.parts_chest",
    "workrooms.utility_console",
  ],
  hydro: [
    "workrooms.planter_row",
    "workrooms.grow_hood",
    "workrooms.planter_row",
    "workrooms.utility_console",
  ],
  airlock: ["quarters.locker_lit", "workrooms.parts_chest"],
  armory: ["quarters.locker_lit", "workrooms.cargo_rack"],
};

const normals: Point[] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];
type Anchor = { x: number; y: number; turn: number };
function boundaryAnchors(
  interior: DerivedInterior,
  tiles: ReadonlyMap<string, string>,
) {
  const result = new Map<string, Anchor[]>();
  for (const {
    partial,
    cell: [x, y],
    room,
  } of interior.floors) {
    if (partial || !room) continue;
    let list = result.get(room);
    if (!list) {
      list = [];
      result.set(room, list);
    }
    for (const [turn, [nx, ny]] of normals.entries()) {
      if (list.length >= 256) break;
      if (tiles.get(x - nx + "," + (y - ny)) === room) continue;
      // Try a module centred on a tile and on a seam. This also follows stair-step
      // changes of the usable floor along sloped and rounded exterior edges.
      for (const shift of [0, 0.5]) {
        list.push({
          x: x + 0.5 - nx * 0.5 + ny * shift,
          y: y + 0.5 - ny * 0.5 - nx * shift,
          turn,
        });
      }
    }
  }
  return result;
}
export type DressingSeed = (id: string) => number | null;

/** Resolve once per projected deck so adjacent decks can use different policies.
 * Gameplay can never opt into preview furniture or unsaved shuffle variations. */
export function resolveOrbitalDecor(
  doc: ShipPrefabDocumentV1,
  kit:
    | Pick<
        import("./ship-view").LocalTemplate,
        "gameplay" | "decor" | "services"
      >
    | undefined,
) {
  if (!kit || kit.services || doc.authoredGameplay) return;
  const settings = kit.gameplay
    ? { placement: "surfaces" as const, seed: 1 }
    : kit.decor;
  if (!settings) return;
  return {
    placement: settings.placement,
    seed: resolveRoomDressingSeed(doc, settings.seed),
  };
}

/** Local visual suggestions. Never fill a partial tile or occupy a gameplay socket or approach. */
export function orbitalDressing(
  doc: ShipPrefabDocumentV1,
  dressed: DressedShip,
  interior: DerivedInterior,
  pieces: ReadonlyMap<string, AuthoredStudyPiece>,
  seed: DressingSeed,
  placement: "study" | "surfaces" = "study",
) {
  const rows: TemplateObjectInstance[] = [];
  if (doc.authoredGameplay) return rows;
  const tiles = new Map(
    interior.floors
      .filter((t) => !t.partial)
      .map((t) => [t.cell.join(), t.room]),
  );
  const supported = (box: Rect, room?: string) => {
    for (let x = Math.floor(box[0]); x < Math.ceil(box[2]); x++)
      for (let y = Math.floor(box[1]); y < Math.ceil(box[3]); y++) {
        const id = tiles.get(x + "," + y);
        if (!id || (room && id !== room)) return false;
      }
    return true;
  };
  const blocked: Rect[] = dressed.components
    .filter((c) => c.placement.mount.attach !== "top")
    .map((c) => c.placement.rect);
  for (const {
    at: [x, y],
    size: [w, h],
  } of dressed.objects)
    blocked.push([x, y, x + w, y + h]);
  const zones = deckApproachZones(
    interior.doors,
    interior.station?.at ?? null,
    () => true,
  );
  const marks: Rect[] = [];
  // Counter-clockwise unit basis. Use one segment per clear metre, avoiding duplicate paint.
  function stripe(id: string, kind: string, p: Point, t: Point, n: Point) {
    if (marks.length >= 96) return;
    const [x, y] = p,
      u = x + t[0] + n[0] * 0.15,
      v = y + t[1] + n[1] * 0.15;
    const box: Rect = [
      Math.min(x, u),
      Math.min(y, v),
      Math.max(x, u),
      Math.max(y, v),
    ];
    if (
      !supported(box) ||
      blocked.some((b) => planRectsOverlap(b, box)) ||
      marks.some((b) => planRectsOverlap(b, box))
    )
      return;
    const room = tiles.get(
      Math.floor((x + u) / 2) + "," + Math.floor((y + v) / 2),
    );
    if (!room || seed(room) === null) return;
    marks.push(box);
    rows.push({
      object: "stripe:" + id,
      piece: "marking." + kind,
      role: "floor",
      view: "deck",
      region: "paint",
      matrix: [
        [t[0], n[0], 0, x],
        [t[1], n[1], 0, y],
        [0, 0, 1, floor + 0.003],
        [0, 0, 0, 1],
      ],
    });
  }
  for (const door of interior.doors) {
    if (!door.exterior && !door.type.includes("airlock")) continue;
    const [a, b] = [door.a, door.b];
    const horizontal = a[1] === b[1];
    if (!horizontal && a[0] !== b[0]) continue;
    for (const sign of [-1, 1])
      for (
        let i = 0;
        i < Math.min(6, Math.floor(Math.hypot(a[0] - b[0], a[1] - b[1])));
        i++
      ) {
        const x = Math.min(a[0], b[0]),
          y = Math.min(a[1], b[1]);
        stripe(
          door.id + ":" + sign + ":" + i,
          "access",
          horizontal
            ? [x + i + (sign < 0 ? 1 : 0), y + 0.32 * sign]
            : [x + 0.32 * sign, y + i + (sign > 0 ? 1 : 0)],
          horizontal ? [sign, 0] : [0, -sign],
          horizontal ? [0, sign] : [sign, 0],
        );
      }
  }
  for (const c of dressed.components) {
    const {
      rect: [x, y, u, v],
      mount,
      quarterTurns,
    } = c.placement;
    if (mount.attach !== "interior") continue;
    const hazard =
      /^(reactor|fuel-tank|coolant-pump|battery|magazine|generator|life-support)\./.test(
        c.component,
      );
    const service = /^(console|computer-core|hydroponics)\./.test(c.component);
    if (!hazard && !service) continue;
    const sides: [Point, Point, Point, number][] = [
      [[u + 0.08, v], [0, -1], [1, 0], v - y],
      [[x, v + 0.08], [1, 0], [0, 1], u - x],
      [[x - 0.08, y], [0, 1], [-1, 0], v - y],
      [[u, y - 0.08], [-1, 0], [0, -1], u - x],
    ];
    sides.forEach(([[a, b], t, n, len], side) => {
      if (service && side !== quarterTurns) return;
      for (let i = 0; i < Math.min(16, Math.floor(len)); i++) {
        const start = i + (len % 1) / 2;
        stripe(
          c.mount + ":" + side + ":" + i,
          hazard ? "hazard" : "service",
          [a + t[0] * start, b + t[1] * start],
          t,
          n,
        );
      }
    });
  }
  for (const room of doc.rooms) {
    if (room.type !== "corridor" || room.label === "LIFT") continue;
    const [x, y, u, v] = room.rect;
    const horizontal = u - x >= v - y;
    const end = Math.min(128, horizontal ? u - x : v - y);
    for (let i = 1; i < end - 1; i += 3)
      stripe(
        room.id + ":" + i,
        "guide",
        horizontal ? [x + i, (y + v) / 2 + 0.5] : [(x + u) / 2 - 0.5, y + i],
        horizontal ? [0, -1] : [1, 0],
        horizontal ? [1, 0] : [0, 1],
      );
  }
  // In-game furniture and storage are server-owned. Only apply flush floor
  // markings and non-interactive wall finishes in free, supported locations.
  // Reserve wall returns too. A console can clear its own wall but clip the next one.
  const walls = orbitalWalls(doc, dressed, pieces, seed, interior, (box) =>
    blocked.push(box),
  );
  if (placement === "surfaces") return [...rows, ...walls];
  blocked.push(...marks, ...zones.map((z) => z.rect));
  for (const { a, b } of interior.partitions)
    blocked.push([
      Math.min(a[0], b[0]) - 0.15,
      Math.min(a[1], b[1]) - 0.15,
      Math.max(a[0], b[0]) + 0.15,
      Math.max(a[1], b[1]) + 0.15,
    ]);
  for (const device of doc.logic?.devices ?? []) {
    if (device.kind !== "button" || !device.at) continue;
    const [x, y] = device.at;
    blocked.push([x - 0.8, y - 0.8, x + 0.8, y + 0.8]);
  }

  const anchors = boundaryAnchors(interior, tiles);
  const rooms = doc.rooms.flatMap(({ id, type, rect, dressingSeed }) => {
    const salt = seed(id);
    const slots = anchors.get(id);
    if (salt === null || !slots?.length || !furniture[type]) return [];
    const owns = dressed.objects.filter((o) => o.room === id);
    const existing = new Set(
      owns.map((o) => TEMPLATE_OBJECT_PIECES[o.designId]),
    );
    for (const { component, placement } of dressed.components) {
      const [x, y, u, v] = placement.rect;
      if (
        placement.mount.attach !== "interior" ||
        tiles.get([Math.floor((x + u) / 2), Math.floor((y + v) / 2)].join()) !==
          id
      )
        continue;
      const model = authoredInteriorComponentPiece(component);
      if (model) existing.add(model);
    }
    const area = (rect[2] - rect[0]) * (rect[3] - rect[1]);
    const keys = furniture[type]!.filter(
      (k) =>
        !existing.has("prop.props_" + k) ||
        type === "bridge" ||
        (k === "lounge.sofa_l" && area >= 20),
    );
    const sofa = owns.find(
      (o) => o.designId === "shipyard.equipment.lounge-sofa",
    );
    const seating = sofa
      ? {
          x: sofa.at[0] + sofa.size[0] / 2,
          y: sofa.at[1] + sofa.size[1] / 2,
          turn: { fore: 0, port: 1, aft: 2, starboard: 3 }[sofa.facing],
          depth:
            sofa.facing === "starboard" || sofa.facing === "port"
              ? sofa.size[1]
              : sofa.size[0],
        }
      : undefined;
    return [
      {
        id,
        type,
        salt,
        rect,
        slots,
        keys,
        seating,
        locked: typeof dressingSeed === "number",
      },
    ];
  });
  let budget = 56000;
  // Interleave rooms so a run of cargo racks cannot spend the bridge's share.
  // Keep the locked rooms independent of shuffled automatic suggestions.
  for (const locked of [true, false]) {
    const group = rooms.filter((room) => room.locked === locked);
    const rounds = Math.max(0, ...group.map((r) => r.keys.length));
    for (let index = 0; index < rounds; index++)
      for (const room of group) {
        const {
          id,
          type,
          salt,
          slots,
          keys,
          rect: [x, y, u, v],
        } = room;
        const key = keys[index];
        if (!key) continue;
        const piece = pieces.get("prop.props_" + key);
        if (!piece || piece.triangles > budget) continue;
        const w = piece.boundsMax[0] - piece.boundsMin[0],
          d = piece.boundsMax[1] - piece.boundsMin[1];
        const centreX = (x + u) / 2,
          centreY = (y + v) / 2;
        const paired = key === "lounge.coffee_table" && room.seating;
        const pieceSeed = Math.floor(
          hash01("furnishing", salt, id, key, index) * 100000,
        );
        let best:
          | {
              cx: number;
              cy: number;
              turn: number;
              size: Point;
              box: Rect;
              score: number;
            }
          | undefined;
        function trySlot(
          cx: number,
          cy: number,
          turn: number,
          scale: number,
          score: number,
        ) {
          if (best && score <= best.score) return;
          const a = (turn % 2 ? w : d) * scale,
            b = (turn % 2 ? d : w) * scale;
          const box: Rect = [
            cx - a / 2 - 0.045,
            cy - b / 2 - 0.045,
            cx + a / 2 + 0.045,
            cy + b / 2 + 0.045,
          ];
          if (
            !supported(
              [box[0] - 0.38, box[1] - 0.38, box[2] + 0.38, box[3] + 0.38],
              id,
            ) ||
            blocked.some((r) => planRectsOverlap(box, r))
          )
            return;
          best = { cx, cy, turn, size: [a, b], box, score };
        }
        if (paired) {
          // Put a low table in front of the actual sofa, not in a random corner.
          const { x, y, turn } = paired,
            [nx, ny] = normals[turn];
          const distance = paired.depth / 2 + d / 2 + 0.21;
          for (const offset of [0, -0.38, 0.38]) {
            trySlot(
              x + nx * distance + ny * offset,
              y + ny * distance - nx * offset,
              turn,
              1,
              8 - Math.abs(offset),
            );
          }
        }
        for (const scale of type === "bridge" || type === "cockpit"
          ? [1, 0.82, 0.65]
          : [1, 0.82]) {
          for (const { x: ax, y: ay, turn } of slots) {
            const [nx, ny] = normals[turn];
            const cx = ax + nx * (0.48 + (d * scale) / 2),
              cy = ay + ny * (0.48 + (d * scale) / 2);
            let score = hash01(pieceSeed, 2 * ax, 2 * ay, turn);
            if (type === "bridge" || type === "cockpit") {
              // Face the pilot from the forward wall, pair the two side banks.
              const target =
                centreY + (index % 2 === 0 ? 1 : -1) * Math.min(2, (v - y) / 4);
              score +=
                (turn === 2 ? 2 : 0) -
                Math.abs(cy - target) * 0.52 +
                (cx - centreX) * 0.4;
            } else if (key === "lounge.plant_tall" && room.seating) {
              score -=
                Math.abs(
                  Math.hypot(cx - room.seating.x, cy - room.seating.y) - 1.75,
                ) * 0.48;
            } else if (key.includes("bed") || key === "lounge.sofa_l") {
              score += turn === 1 ? 1.25 : 0;
              if (room.seating)
                score +=
                  Math.hypot(cx - room.seating.x, cy - room.seating.y) * 0.46;
            }
            trySlot(cx, cy, turn, scale, score);
          }
          if (best) break;
        }
        if (!best) continue;
        const { cx, cy, turn, size, box } = best;
        rows.push({
          object: "decor:" + id + ":" + index,
          piece: piece.id,
          view: "deck",
          role: "room-content",
          region: "staging",
          matrix: fittedObjectMatrix(piece, [cx, cy], size, 2.1, turn, floor),
        });
        if (key === "lounge.sofa_l")
          room.seating = { x: cx, y: cy, turn, depth: size[turn % 2 ? 1 : 0] };
        budget -= piece.triangles;
        blocked.push(box);
      }
  }
  return [...rows, ...walls];
}
