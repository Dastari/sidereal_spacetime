import type { DressedShip } from "@sidereal/sim/ship-dresser";
import { TEXEL } from "@sidereal/content/construction-grammar";
import type { RoomTypeId } from "@sidereal/content/construction-grammar";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import type { AuthoredTemplatePlan } from "@sidereal/sim/authored-template-plan";
import type { DressingSeed } from "./orbital-dressing";
import { prefabToShipLocal } from "./frames";

export type Transfer = {
  art: "badge" | "registry" | "room" | "poster" | "orbit";
  text: string;
  room?: string;
  type?: RoomTypeId;
  light?: boolean;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  width: number;
  height: number;
};

export function printVertices(d: Transfer, origin: readonly [number, number]) {
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].flatMap(([u, v]) =>
    prefabToShipLocal(
      [
        d.x - (d.ny * u * d.width) / 2,
        d.y + (d.nx * u * d.width) / 2,
        d.z + (v * d.height) / 2,
      ],
      origin,
    ),
  );
}

type Rail = Pick<Transfer, "nx" | "ny" | "x" | "y" | "z"> & {
  inset: number;
  room: string;
};
const railId = (r: Rail, i = 0) =>
  [r.room, r.x - i * r.ny, r.y + i * r.nx, r.z, r.nx, r.ny, r.inset].join();

// Print only on continuous, installed sockets. A label cannot span a window,
// angled end, missing panel, half partition or change of wall thickness.
export function orbitalPrints(
  doc: ShipPrefabDocumentV1,
  plan: AuthoredTemplatePlan,
  view: "deck" | "flight",
  decor?: DressingSeed,
  objects: readonly { object: string; piece?: string; region?: string }[] = [],
  components: DressedShip["components"] = [],
): Transfer[] {
  if (doc.authoredGameplay) return [];
  const deck = plan.interiors[0];
  const signs = view === "deck" && deck && decor;
  const floor = new Map(
    signs
      ? deck.floors
          .filter((f) => !f.partial)
          .map((f) => [f.cell.join(), f.room])
      : [],
  );
  const tall = signs
    ? components.filter(
        (c) =>
          c.placement.mount.attach === "interior" &&
          c.placement.z[1] * TEXEL > 1.55,
      )
    : [];
  const rails = new Map<string, Rail>();
  const prints: Transfer[] = [];
  for (const row of plan.instances) {
    if ((row.view !== "both" && row.view !== view) || row.verticalProfile)
      continue;
    const belt = row.piece.startsWith("belt.");
    if (!belt && !row.piece.startsWith("wall.straight.")) continue;
    const [a, b, c] = row.matrix;
    const length = Math.hypot(a[0], b[0]);
    // At a right-angle corner the source extends beyond the miter. Only
    // the last full metre can support a cabin label. Never stamp its exterior.
    const corner =
      belt &&
      length > 1 &&
      length < 1.5 &&
      row.clipPlanes?.every(
        ([x, y]) => Number.isInteger(x) && Number.isInteger(y),
      );
    if ((!corner && length !== 1 && length !== 2) || a[0] * b[0] !== 0)
      continue;
    const nx = b[0] / length,
      ny = -a[0] / length;
    if (
      !corner &&
      (row.piece === "belt.navy" || row.piece === "belt.porcelain") &&
      c[2] >= 1.5 &&
      prints.length < 48
    ) {
      const badge = length === 2;
      const text = (badge ? doc.markings.name : doc.markings.number).trim();
      if (text || (badge && doc.markings.emblem !== "none"))
        prints.push({
          art: badge ? "badge" : "registry",
          text,
          light: row.piece === "belt.porcelain",
          x: a[3] + a[0] / 2 + nx * 0.396,
          y: b[3] + b[0] / 2 + ny * 0.396,
          z: c[3] + c[2] * 0.548,
          nx,
          ny,
          width: length * (badge ? 0.77 : 0.66),
          height: badge ? Math.min(1.29, c[2] * 0.41) : 0.23,
        });
    }
    if (!signs || c[2] < 1.5 || (belt && row.region !== deck.volume)) continue;
    for (const s of belt ? [-1] : [-1, 1]) {
      for (let i = 0; i < Math.floor(length); i++) {
        const shift =
          corner && (!Number.isInteger(a[3]) || !Number.isInteger(b[3]))
            ? length - 1
            : 0;
        const x = a[3] - ny * (i + 0.5 + shift),
          y = b[3] + nx * (i + 0.5 + shift);
        if (
          corner &&
          row.clipPlanes?.some(
            ([u, v, , w]) =>
              u * (x + s * nx * 0.25) + v * (y + s * ny * 0.25) + w < 0.24,
          )
        )
          continue;
        if (
          tall.some(
            ({
              placement: {
                rect: [l, t, r, b],
              },
            }) =>
              x + s * nx * 0.65 >= l &&
              x + s * nx * 0.65 <= r &&
              y + s * ny * 0.65 >= t &&
              y + s * ny * 0.65 <= b,
          )
        )
          continue;
        const room = floor.get(
          [Math.floor(x + s * nx * 0.5), Math.floor(y + s * ny * 0.5)].join(),
        );
        if (!room) continue;
        const rail = {
          room,
          x,
          y,
          z: c[3] + c[2],
          nx: nx * s,
          ny: ny * s,
          inset: belt ? 0.254 : 0.13 * Math.hypot(a[1], b[1]),
        };
        rails.set(railId(rail), rail);
      }
    }
  }
  if (!signs) return prints;
  const rooms = new Map(doc.rooms.map((r) => [r.id, r]));
  const occupied = new Set(objects.map((p) => p.object));
  const crewPosters = new Set(
    objects
      .filter((o) => o.piece === "prop.props_lounge.poster_goodcrew")
      .map((o) => o.region),
  );
  const posters = new Map<string, { score: number; print: Transfer }>();
  const best = new Map<string, { score: number; print: Transfer }>();
  for (const r of rails.values()) {
    const room = rooms.get(r.room);
    if (room?.type === "lounge" || room?.type === "medbay") {
      const { x, y, nx, ny, inset } = r;
      const turn = nx === 1 ? 0 : ny === 1 ? 1 : nx === -1 ? 2 : 3;
      const score = 4 * ny + nx + (rails.has(railId(r, -1)) ? 1 : 0);
      if (
        score > (posters.get(r.room)?.score ?? -Infinity) &&
        !occupied.has(`wall:${r.room}:${x},${y}:${turn}`) &&
        !doc.logic?.devices.some(
          (d) =>
            d.kind === "button" &&
            d.at &&
            Math.hypot(x - d.at[0], y - d.at[1]) < 1,
        )
      ) {
        posters.set(r.room, {
          score,
          print: {
            art:
              room.type === "lounge" && crewPosters.has(r.room)
                ? "orbit"
                : "poster",
            text: "",
            type: room.type,
            room: r.room,
            x: x + nx * inset,
            y: y + ny * inset,
            z: r.z - 0.94,
            width: 0.69,
            height: 0.85,
            nx,
            ny,
          },
        });
      }
    }
    if (
      !room ||
      !room.label.trim() ||
      room.type === "corridor" ||
      rails.has(railId(r, -1)) ||
      !rails.has(railId(r, 1))
    )
      continue;
    let n = 2;
    while (rails.has(railId(r, n))) n++;
    // Prefer the long back wall, then an end wall. The print stays on
    // that physical face as the camera orbits, even when viewed edge-on.
    const score = 4 * r.ny + r.nx + Math.min(n, 4);
    if ((best.get(r.room)?.score ?? -Infinity) >= score) continue;
    const { nx, ny, inset } = r;
    const width = Math.min(
      n - 0.63,
      Math.max(1.22, 0.181 * room.label.length + 0.42),
    );
    best.set(r.room, {
      score,
      print: {
        art: "room",
        room: r.room,
        text: room.label,
        type: room.type,
        x: r.x - (ny * (n - 1)) / 2 + nx * inset,
        y: r.y + (nx * (n - 1)) / 2 + ny * inset,
        z: r.z - 0.242,
        nx,
        ny,
        width,
        height: 0.313,
      },
    });
  }
  for (const [room, { print }] of [...best, ...posters]) {
    if (prints.length >= 64) break;
    if (decor(room) !== null) prints.push(print);
  }
  return prints;
}
