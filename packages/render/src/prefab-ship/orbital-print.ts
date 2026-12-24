import { shownMarkings } from "@sidereal/content/display-names";
import type { DressedShip } from "@sidereal/sim/ship-dresser";
import { TEXEL } from "@sidereal/content/construction-grammar";
import type { RoomTypeId } from "@sidereal/content/construction-grammar";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import type { AuthoredTemplatePlan } from "@sidereal/sim/authored-template-plan";
import type { DressingSeed } from "./orbital-dressing";
import {
  panelInstrument,
  consoleInstruments,
  type Instrument,
  type InstrumentObject,
} from "./orbital-instruments";
import { prefabToShipLocal } from "./frames";

export type Transfer = {
  art: "badge" | "registry" | "room" | "poster" | "orbit" | Instrument;
  slope?: number;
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
        d.x - (d.ny * u * d.width + d.nx * v * d.height * (d.slope ?? 0)) / 2,
        d.y + (d.nx * u * d.width - d.ny * v * d.height * (d.slope ?? 0)) / 2,
        d.z + (v * d.height) / 2,
      ],
      origin,
    ),
  );
}

type Rail = Pick<Transfer, "nx" | "ny" | "x" | "y" | "z"> & {
  inset: number;
  displayHeight?: number;
  faceLength?: number;
  workLight: boolean;
  low: boolean;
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
  objects: readonly InstrumentObject[] = [],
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
  const lowBezels: Rail[] = [];
  const prints: Transfer[] = [];
  const markings = shownMarkings(doc);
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
    const shortened = !belt && length > 0 && length < 1;
    if (
      (!corner && !shortened && length !== 1 && length !== 2) ||
      a[0] * b[0] !== 0
    )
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
      const text = (badge ? markings.name : markings.number).trim();
      if (text || (badge && markings.emblem !== "none"))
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
    // Short C partitions retain their authored bezel. They cannot carry a
    // header or extend a neighbouring full-height run.
    const low = c[2] < 1.5 || shortened;
    if (
      !signs ||
      (low && (row.piece !== "wall.straight.c" || c[2] < 1)) ||
      (belt && row.region !== deck.volume)
    )
      continue;
    for (const s of belt ? [-1] : [-1, 1]) {
      for (let i = 0; i < (shortened ? 1 : Math.floor(length)); i++) {
        const shift =
          corner && (!Number.isInteger(a[3]) || !Number.isInteger(b[3]))
            ? length - 1
            : 0;
        const centre = shortened ? length / 2 : i + 0.5 + shift;
        const x = a[3] - ny * centre,
          y = b[3] + nx * centre;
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
          low,
          // The inboard cornice in orbital_belt.py occupies the header
          // band only. Keep the lower socket usable for equipment.
          workLight: ["belt.rib", "belt.signal", "belt.cassette"].includes(
            row.piece,
          ),
          x,
          y,
          z: c[3] + c[2],
          nx: nx * s,
          ny: ny * s,
          // Only the C partition contains the square instrument bezel.
          displayHeight:
            row.piece === "wall.straight.c" && length <= 1 ? c[2] : undefined,
          faceLength: length,
          inset: belt ? 0.254 : 0.13 * Math.hypot(a[1], b[1]),
        };
        if (low) lowBezels.push(rail);
        else rails.set(railId(rail), rail);
      }
    }
  }
  if (!signs) return prints;
  const rooms = new Map(doc.rooms.map((r) => [r.id, r]));
  const occupied = new Map(objects.map((p) => [p.object, p.piece]));
  const crewPosters = new Set(
    objects
      .filter((o) => o.piece === "prop.props_lounge.poster_goodcrew")
      .map((o) => o.region),
  );
  const panels: (Transfer & { room: string })[] = [];
  const posters = new Map<string, { score: number; print: Transfer }>();
  const best = new Map<string, { score: number; print: Transfer }>();
  for (const r of [...rails.values(), ...lowBezels]) {
    const room = rooms.get(r.room);
    const { x, y, nx, ny, inset } = r;
    const turn = nx === 1 ? 0 : ny === 1 ? 1 : nx === -1 ? 2 : 3;
    const sx = ny ? Math.floor(x) + 0.5 : x;
    const sy = nx ? Math.floor(y) + 0.5 : y;
    const key = `wall:${r.room}:${sx},${sy}:${turn}`;
    const vacant =
      !occupied.has(key) &&
      !doc.logic?.devices.some(
        (d) =>
          d.kind === "button" &&
          d.at &&
          Math.hypot(x - d.at[0], y - d.at[1]) < 1,
      );
    // A double reader installed on a three-line plate needs a blank
    // carrier behind it, or the original light bars cross both screens.
    const reader = occupied.get(key) === "prop.props_walls.walls_qb_glyph";
    if (room && r.displayHeight && (vacant || reader)) {
      // A corridor repeats the motif of the cabin on the far side.
      const other = floor.get(
        [Math.floor(x - nx * 0.5), Math.floor(y - ny * 0.5)].join(),
      );
      const type =
        room.type === "corridor" && other
          ? (rooms.get(other)?.type ?? room.type)
          : room.type;
      const art = reader
        ? "adapter"
        : panelInstrument(
            type,
            !r.low &&
              ((Math.floor(x + y) + (nx < 0 || ny < 0 ? 1 : 0)) & 1) === 0,
          );
      if (art)
        panels.push({
          art,
          text: "",
          room: r.room,
          x: x + nx * inset,
          y: y + ny * inset,
          z: r.z - r.displayHeight * (1 - 0.8875 / 1.75),
          nx,
          ny,
          width: 0.625 * (r.faceLength ?? 1),
          height: (r.displayHeight * 0.68) / 1.75,
        });
    }
    if (r.low) continue;
    if (room?.type === "lounge" || room?.type === "medbay") {
      const score = 4 * ny + nx + (rails.has(railId(r, -1)) ? 1 : 0);
      if (score > (posters.get(r.room)?.score ?? -Infinity) && vacant) {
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
      r.workLight ||
      rails.get(railId(r, -1))?.workLight === false
    )
      continue;
    let n = 1;
    while (rails.get(railId(r, n))?.workLight === false) n++;
    if (n < 2) continue;
    // Prefer the long back wall, then an end wall. The print stays on
    // that physical face as the camera orbits, even when viewed edge-on.
    const score = 4 * r.ny + r.nx + Math.min(n, 4);
    if ((best.get(r.room)?.score ?? -Infinity) >= score) continue;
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
  const mounts = new Map(
    components.map((c) => ["mount:" + c.mount, c.component]),
  );
  for (const row of objects) {
    if (prints.length >= 64) break;
    if (!row.matrix) continue;
    const [a, b] = row.matrix;
    const room =
      row.region && rooms.has(row.region)
        ? row.region
        : floor.get([Math.floor(a[3]), Math.floor(b[3])].join());
    const type = room && rooms.get(room)?.type;
    if (!room || !type || decor(room) === null) continue;
    const faces = consoleInstruments(row, room, type, mounts.get(row.object));
    if (prints.length + faces.length <= 64) prints.push(...faces);
  }
  // Prioritise diagnostics at treatment bays when a dense ship reaches the cap.
  panels.sort((a, b) => Number(b.art === "pulse") - Number(a.art === "pulse"));
  for (const panel of panels) {
    if (prints.length >= 64) break;
    const poster = posters.get(panel.room)?.print;
    if (poster && poster.x === panel.x && poster.y === panel.y) continue;
    if (decor(panel.room) !== null) prints.push(panel);
  }
  return prints;
}

// A full sign is 256 × 128. Share that space between eight small wall
// gauges or four widescreen instruments. Pack pairs first to avoid splitting
// one display across two rows. Keep room names at full resolution.
export function printAtlas(prints: readonly Transfer[]) {
  const tiles: Transfer[] = [];
  const keys = new Map<string, number>();
  const ids = prints.map((p) => {
    const key = JSON.stringify([
      p.art,
      p.text,
      p.type,
      p.light,
      p.width > p.height * 1.3,
    ]);
    const id = keys.get(key);
    if (id !== undefined) return id;
    keys.set(key, tiles.length);
    return tiles.push(p) - 1;
  });
  // When the deck also has instruments, stack two narrow strip decals
  // in one sign cell. Leave flight-only atlases as authored.
  const isSign = (art: Transfer["art"]) =>
    ["badge", "registry", "poster", "room", "orbit"].includes(art);
  const mixed = tiles.some((tile) => !isSign(tile.art));
  const slots = tiles.map((tile) => {
    const sign = isSign(tile.art);
    return {
      tile,
      w: sign ? 256 : tile.width > tile.height * 1.3 ? 128 : 64,
      h: sign && !(mixed && tile.art === "registry") ? 128 : 64,
      x: 0,
      y: 0,
    };
  });
  const columns = Math.min(4, slots.length);
  // Count 64 px squares within one sign at a time, in reading order.
  let cursor = 0;
  for (const slot of [...slots].sort((a, b) => b.h - a.h || b.w - a.w)) {
    const sign = Math.floor(cursor / 8);
    slot.x = (sign % columns) * 256 + (cursor % 4) * 64;
    slot.y = Math.floor(sign / columns) * 128 + (cursor % 8 >= 4 ? 64 : 0);
    cursor += (slot.w / 64) * (slot.h / 64);
  }
  const height = columns ? Math.ceil(cursor / (columns * 8)) * 128 : 0;
  return {
    slots,
    width: columns * 256,
    height,
    cells: ids.map((id) => slots[id]),
  };
}
