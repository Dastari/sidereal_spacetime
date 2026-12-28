/** npx tsx scripts/placed-geometry.ts [plan id ...]
 * Review candidates, in wing metres (x, y, up). Bounds flag places to inspect,
 * not proof of a collision: a shelf can have a gap in it. */
import { meshFaces } from "../packages/render/src/station/flat-overlaps";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import {
  compileStation,
  stationDeckElevation,
  PINNED_STATION_PLANS,
  stationFixtureSize,
  stationToWing,
  type StationPlanDocument,
} from "@sidereal/sim/station-structure";
import { padRect } from "@sidereal/sim/station-pad";
import { wallPrintsOf } from "@sidereal/sim/station-wall-signs";
import {
  stationDrawRows,
  stationFurnishWalls,
} from "@sidereal/content/station-furnish";
import { overheadRows } from "../packages/render/src/gantry-rows";
import {
  stationFurnishTestKit,
  readRuntimeKit,
} from "../packages/render/src/station-furnish/furnish-test-kit";
import { stationFurnishPiecesOf } from "../packages/render/src/station-furnish/game-furnish";
import {
  createStationGeometry,
  type StationGeometry,
} from "../packages/render/src/station/geometry";
import {
  createStationPieces,
  STATION_OPENING_HEIGHT_M,
} from "../packages/render/src/station/pieces";
import { createStationKit } from "../packages/render/src/station-kit/kit-file";
import { STATION_KIT_URLS } from "../packages/render/src/station-kit/game-kit";
import { leafPanels } from "../packages/render/src/station-kit/runs";
import {
  box,
  around,
  contact,
  compare,
  joint,
  report,
  type Finding,
  type Part,
} from "./placed-geometry-pairs";
import { STATION_PIECES } from "@sidereal/content/station-furnish-pieces";
import { stationSigns } from "@sidereal/content/station-wayfinding";
import {
  overheadBox,
  signHalfDepth,
  WALL_FACE_M,
  stationNeons,
  neonSize,
  NEON_BOARD,
  STATION_CUT_WALL_M,
} from "@sidereal/sim/station-sign-shadow";
import { neonBoardPlace } from "../packages/render/src/station-signs/overhead";
import { stationKitLinks } from "../packages/render/src/station-ways-kit";

import { stationKitPieces } from "../packages/render/src/station-kit/kit-pieces";
import { pathToFileURL } from "node:url";
import {
  drawPipeEnd,
  pipeEnds,
} from "../packages/render/src/station-furnish/pipe-ends";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { ringBody } from "../packages/render/src/jump-gate/ring";
import { podBody } from "../packages/render/src/jump-gate/wild";
import {
  stationRoofMounts,
  stationRoofFields,
} from "../packages/render/src/station/roof-fields";
const RAD = Math.PI / 180;
// Local socket heights and offsets from station_furnish/plant_hall.py.
const ends: Record<string, number[][]> = {
  "tray.cable.2": [
    [0, -1, 0.06],
    [0, 1, 0.06],
  ],
  "rack.pipe.6": [-3, 3].flatMap((x) =>
    [-0.9, -0.3, 0.12, 0.5, 0.82].map((y) => [x, y, y === -0.9 ? 2.62 : 2.52]),
  ),
  "riser.pump": [
    [0, 0, 1.2],
    [0, 2.12, 2.52],
  ],
};
for (const [key, start, run] of [
  ["cool.xl", 3.3, 4.8],
  ["cool.xxl", 3.3, 3.5],
  ["fuel.xl", 0.8, 5.35],
  ["fuel.xxl", 0.8, 4.05],
  ["power.xl", 1.86, 4.15],
  ["power.xxl", 1.86, 2.85],
  ["tank", 1.4, -0.28],
] as const)
  ends["riser." + key] = [
    [0, 0, start],
    [0, run, 2.52],
  ];

// A single rack has several parallel lines and empty corners inside its box.
// At the bend, check the tip against actual metal. Allow the socket to reach
// the centre of a pipe (13 cm fuel, 17 cm coolant).
function rackGap(part: Part, at: [number, number, number], radius: number) {
  const { positions, indices } = part.faces!;
  const point = new Vector3(at[0], at[2], -at[1]),
    out = new Vector3();
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3();
  let gap = Infinity;
  for (let i = 0; i < indices.length; i += 3) {
    Vector3.FromArrayToRef(positions, 3 * indices[i], a);
    Vector3.FromArrayToRef(positions, 3 * indices[i + 1], b);
    Vector3.FromArrayToRef(positions, 3 * indices[i + 2], c);
    gap = Math.min(
      gap,
      Vector3.ProjectOnTriangleToRef(point, a, b, c, out) - radius,
    );
    if (gap <= 0) return 0;
  }
  return gap;
}

export function stationSurvey() {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const kit = stationFurnishTestKit(),
    { dress, fixture, scenery } = stationFurnishPiecesOf(kit),
    structure = createStationKit(STATION_KIT_URLS.flatMap(readRuntimeKit)),
    pieces = createStationPieces({
      ...stationKitPieces(structure),
      link: stationKitLinks(structure),
      fixture,
    });
  function draw(name: string, paint: (s: StationGeometry) => void) {
    const g = createStationGeometry(0);
    paint(g);
    const mesh = g.build(name, scene);
    if (!mesh) return;
    const [faces] = meshFaces(mesh);
    mesh.dispose();
    return around(name, faces);
  }
  function survey(
    { plan, furnish }: StationPlanDocument,
    criticalOnly = false,
    onlyRoom?: string,
  ) {
    const station = compileStation(plan, furnish),
      prints = wallPrintsOf(plan, furnish);
    const found: Finding[] = [],
      boards = stationSigns(plan),
      neons = plan.fixtures.some((f) => f.kind === "neon")
        ? stationNeons(plan)
        : [];
    for (const room of plan.rooms) {
      if (onlyRoom && room.id !== onlyRoom) continue;
      const place = [plan.id, room.deck, room.wing, room.id].join("/"),
        wing = plan.wings.find((w) => w.id === room.wing)!;
      const add = (
        kind: string,
        a: Part,
        b: Part,
        { depth, at } = contact(a, b),
      ) => found.push({ place, kind, a: a.name, b: b.name, at, depth });
      const zones: Part[] = [];
      for (const o of station.decks.get(room.deck)!.openings) {
        if (!o.rooms.includes(room.id) || !o.passable) continue;
        const [ax, ay] = stationToWing(wing, o.a),
          [bx, by] = stationToWing(wing, o.b),
          x = (ax + bx) / 2,
          y = (ay + by) / 2,
          swap = Math.abs(ay - by) > Math.abs(ax - bx),
          w = Math.hypot(ax - bx, ay - by),
          h = STATION_OPENING_HEIGHT_M[o.kind];
        zones.push(
          box(
            "opening " + o.id,
            x,
            y,
            0.04,
            w - 0.24,
            2 * WALL_FACE_M,
            h,
            swap,
          ),
        );
        for (const p of leafPanels(structure, o.kind, w)) {
          const leaf = draw(p.id, (s) =>
            structure.stamp(s, p.id, 0, 0, 0, 0, {
              stretch: [p.width / structure.piece(p.id)!.cells[0], 1, 1],
            }),
          )!;
          const end = p.from + leaf.hi[0] + p.travel,
            start = p.from + leaf.lo[0];
          for (const sign of [-1, 1]) {
            const u = (sign * (start + end)) / 2,
              v = sign * (p.y + (leaf.lo[1] + leaf.hi[1]) / 2);
            zones.push(
              box(
                "leaf " + o.id,
                x + (swap ? -v : u),
                y + (swap ? u : v),
                leaf.lo[2],
                end - start,
                leaf.hi[1] - leaf.lo[1],
                leaf.hi[2],
                swap,
              ),
            );
          }
        }
      }

      const objects: Part[] = [],
        use = new Map<Part, Part[]>(),
        hungItems = new Set<Part>();
      for (const l of plan.links) {
        if (!l.stops.some((stop) => stop.room === room.id)) continue;
        const floors = l.stops.map((stop) =>
          stationDeckElevation(plan, stop.deck),
        );
        const [x, y, x1, y1] = l.rect;
        const item = draw(l.id, (s) =>
          pieces.link[l.kind](s.at(x, y), {
            w: x1 - x,
            d: y1 - y,
            from: Math.min(...floors),
            to: Math.max(...floors),
            at: stationDeckElevation(plan, room.deck),
            of: { plan, id: l.id, deck: room.deck, station },
          }),
        );
        if (item) objects.push(item);
      }
      for (const f of plan.fixtures)
        if (f.room === room.id) {
          const item = draw(f.id, (s) =>
            (pieces.fixture[f.kind] ?? pieces.box)(
              s.at(...f.at, f.raisedM ?? 0, f.rotationDeg * RAD),
              { ...f, size: stationFixtureSize(f) ?? [1, 1, 1], far: false },
            ),
          );
          if (item) objects.push(item);
        }
      const hung = stationFurnishWalls(furnish, room.id);
      const rows = stationDrawRows(furnish, room.id),
        finish = furnish?.pipeReturns?.includes(room.id);
      const sockets = pipeEnds(rows, room.id, plan.id);
      const terminals: { part: Part; at: [number, number, number] }[] = [];
      if (finish)
        for (const [id, end] of sockets.entries()) {
          const part = draw("termination#" + id, (s) => drawPipeEnd(s, end))!;
          objects.push(part);
          // The far end must meet the machine, as well as the near end meeting the pipe.
          if (end.sleeve)
            terminals.push({
              part,
              at: [
                end.at[0] + Math.cos(end.turn) * end.sleeve,
                end.at[1] + Math.sin(end.turn) * end.sleeve,
                end.at[2],
              ],
            });
        }

      for (const [i, row] of [
        ...rows,
        ...overheadRows(plan, room.id),
      ].entries()) {
        const item = draw(row[0] + "#" + i, (s) =>
          dress!(s, s, {
            row,
            far: false,
            underGuide:
              plan.id === "keystone" &&
              (room.id === "promw" || room.id === "lounge"),
          }),
        );
        if (!item) throw Error("Missing " + row[0]);
        objects.push(item);
        if (criticalOnly) continue;
        if (hung.has(i)) hungItems.add(item);
        const [, x, y, , deg] = row,
          c = Math.cos(deg * RAD),
          s = Math.sin(deg * RAD);
        for (const socket of sockets)
          if (socket.index === i) terminals.push({ part: item, at: socket.at });
        for (const [u, v, h] of ends[row[0]] ?? [])
          terminals.push({
            part: item,
            at: [x + c * u - s * v, y + s * u + c * v, row[3] + h],
          });
        const spots = STATION_PIECES.get(row[0])?.use ?? [];
        const access = spots
          .filter(([kind]) => kind === "use" || kind === "customer")
          .map(([, u, v]) =>
            box(
              "access",
              x + u * c - v * s,
              y + u * s + v * c,
              0.03,
              0.6,
              0.6,
              1.4,
            ),
          );
        if (/^locker/.test(row[0]))
          for (const u of [-0.5, 0.5])
            access.push(
              box(
                "access",
                x + u * c + 0.68 * s,
                y + u * s - 0.68 * c,
                0.03,
                0.6,
                0.6,
                1.4,
              ),
            );
        if (access.length) use.set(item, access);
      }
      for (const berth of plan.berths) {
        if (
          berth.kind !== "pad" ||
          (berth.room !== room.id && berth.hangar !== room.id)
        )
          continue;
        const pad = padRect(plan, berth);
        if (!pad) continue;
        const [x, y, x1, y1] = pad,
          path = box(
            "pad " + berth.id,
            (x + x1) / 2,
            (y + y1) / 2,
            0,
            x1 - x,
            y1 - y,
            room.storeys * plan.deckPitchM,
          );
        for (const a of objects)
          if (contact(a, path).depth > 0.03) add("pad", a, path);
      }
      for (const a of objects)
        for (const b of zones)
          if (contact(a, b).depth > 0.001) add("door", a, b);

      const signs: Part[] = [];
      for (const b of boards)
        if (b.room === room.id)
          for (const one of b.second ? [b, b.second] : [b]) {
            const { at, bottom, width, height } = overheadBox(one, room.rect);
            signs.push(
              box(
                one.id,
                ...at,
                bottom,
                width,
                2 * signHalfDepth(height) + 0.4,
                bottom + height,
                !!(one.across[0] % 2),
              ),
            );
          }
      for (const { fixture, door } of neons)
        if (door.from === room.id) {
          const { at, bottom, width } = neonBoardPlace(
            door,
            neonSize(fixture, door.name).width,
            room.rect,
            false,
            STATION_CUT_WALL_M,
          );
          signs.push(
            box(
              fixture.id,
              ...at,
              bottom,
              width,
              0.46,
              bottom + NEON_BOARD.height,
              !!(door.facing % 2),
            ),
          );
        }
      for (const p of prints)
        if (p.room === room.id) {
          const [x, y] = p.at,
            turn = (p.facing * Math.PI) / 2;
          signs.push(
            box(
              p.name,
              x - 0.35 * Math.sin(turn),
              y - 0.35 * Math.cos(turn),
              p.bare ? 2.55 : p.high ? 2.05 : 1.6,
              p.width,
              0.7,
              3.2,
              !!(p.facing % 2),
            ),
          );
        }
      for (const sign of signs)
        for (const a of objects)
          if (contact(a, sign).depth > 0.001) add("sign", a, sign);
      if (criticalOnly) continue;
      const [x0, y0, x1, y1] = room.rect;
      const walls = [
        box(
          "west",
          x0,
          y0 + (y1 - y0) / 2,
          0,
          2 * WALL_FACE_M,
          y1 - y0,
          plan.clearHeightM,
        ),
        box(
          "east",
          x1,
          y0 + (y1 - y0) / 2,
          0,
          2 * WALL_FACE_M,
          y1 - y0,
          plan.clearHeightM,
        ),
        box(
          "south",
          (x0 + x1) / 2,
          y0,
          0,
          x1 - x0,
          2 * WALL_FACE_M,
          plan.clearHeightM,
        ),
        box(
          "north",
          (x0 + x1) / 2,
          y1,
          0,
          x1 - x0,
          2 * WALL_FACE_M,
          plan.clearHeightM,
        ),
      ];
      for (const { part, at } of terminals) {
        let distance = Infinity,
          nearest: Part | undefined;
        for (const b of [...walls, ...objects]) {
          if (b === part) continue;
          let gap = Math.hypot(
            ...at.map((v, k) => Math.max(0, v - b.hi[k], b.lo[k] - v)),
          );
          if (
            gap < 0.3 &&
            b.name.startsWith("rack.end.") &&
            /^riser\.(cool|fuel|tank|pump)/.test(part.name)
          )
            gap = rackGap(
              b,
              at,
              /^riser\.(fuel|tank)/.test(part.name) ? 0.13 : 0.17,
            );
          if (gap < distance) {
            nearest = b;
            distance = gap;
          }
        }
        if (nearest && distance > 0.03)
          add("end", part, nearest, { depth: distance, at });
      }
      for (const [i, a] of objects.entries()) {
        const outside = Math.max(
          x0 - a.lo[0],
          a.hi[0] - x1,
          y0 - a.lo[1],
          a.hi[1] - y1,
        );
        if (
          outside > 0.03 &&
          !(
            outside <= WALL_FACE_M + 0.01 &&
            /^(gantry\.post|.*-lift-)/.test(a.name)
          )
        )
          add(
            "outside",
            a,
            walls[
              [x0 - a.lo[0], a.hi[0] - x1, y0 - a.lo[1], a.hi[1] - y1].indexOf(
                outside,
              )
            ],
            { at: contact(a, a).at, depth: outside },
          );
        const others = [...walls, ...objects.filter((b) => b !== a)];
        if (
          a.lo[2] > 0.03 &&
          !hungItems.has(a) &&
          !others.some((b) => contact(a, b).depth >= -0.03)
        )
          add(
            "floating",
            a,
            { ...a, name: "floor" },
            { at: contact(a, a).at, depth: a.lo[2] },
          );
        for (const front of use.get(a) ?? [])
          for (const b of others)
            if (!joint(a, b) && contact(front, b).depth > 0.15)
              add("access", a, b, contact(front, b));
        for (const b of objects.slice(i + 1)) compare(place, a, b, found);
      }
    }
    if (!criticalOnly) {
      const outside: Part[] = [];
      for (const [i, row] of (furnish?.outside ?? []).entries()) {
        const a = draw(row[0] + "#" + i, (s) => scenery!(s, row, false));
        if (!a) throw Error("Missing " + row[0]);
        for (const b of outside) compare(plan.id + "/outside", a, b, found);
        outside.push(a);
      }
      const mounts = stationRoofMounts(plan),
        fields = stationRoofFields(plan);
      for (const [i, m] of mounts.entries()) {
        const bounds = (f: typeof m, name: string) =>
          box(name, ...f.at, 0, f.width, f.depth, 10);
        for (const [j, field] of fields.entries())
          if (m.room === field.room) {
            const a = bounds(m, "mount#" + i),
              b = bounds(field, "roof field#" + j),
              hit = contact(a, b);
            if (hit.depth > 0.03)
              found.push({
                place: plan.id + "/roof/" + m.room,
                kind: "sign",
                a: a.name,
                b: b.name,
                ...hit,
              });
          }
      }
      for (const [key, look] of Object.entries(GATE_LOOKS))
        if (look.plan.id === plan.id) {
          const parts: Part[] = [];
          const put = (id: string, paint: Parameters<typeof draw>[1]) => {
            const part = draw(id + "#" + parts.length, paint);
            if (!part) return;
            for (const b of parts) compare(key + "/outside", part, b, found);
            parts.push(part);
          };
          for (const body of look.parts)
            for (const { piece, wing: id, room, at, turns = 0 } of look.roofs) {
              const wing = plan.wings.find((w) => w.id === id)!,
                r = plan.rooms.find((r) => r.id === room)!;
              const z =
                (r.deck + r.storeys - plan.wings[0].decks[0]) *
                  plan.deckPitchM -
                0.1;
              put(piece, (s) =>
                structure.stamp(
                  s
                    .at(...body.at, 0, body.heading)
                    .at(...wing.origin, z, wing.angleDeg * RAD),
                  piece,
                  ...at,
                  0,
                  (turns * Math.PI) / 2,
                ),
              );
            }
          for (const [piece, points] of [
            ["dock.approach.bar", look.lamps],
            ["dock.lane.post", look.posts],
          ] as const)
            for (const [x, y] of points)
              for (const side of [x, -x])
                put(look.lampPiece ?? piece, (s) =>
                  structure.stamp(s, look.lampPiece ?? piece, side, y, 0, 0),
                );
          for (const along of look.rings ?? [])
            put("ring", (s) => ringBody(structure, s.at(0, along)));
          look.pods?.forEach((p, i) =>
            put("pod", (s) => podBody(s, p, i, look.leanDeg, structure)),
          );
        }
    }
    return found;
  }
  return { survey, dispose: () => engine.dispose() };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const scanner = stationSurvey(),
    hits: Finding[] = [];
  try {
    for (const doc of PINNED_STATION_PLANS)
      if (
        process.argv.slice(2).includes(doc.plan.id) ||
        (process.argv.length === 2 && doc.plan.id !== "nelcynda")
      ) {
        const start = performance.now(),
          rows = scanner.survey(doc);
        console.error(
          doc.plan.id,
          doc.plan.rooms.length,
          "rooms",
          rows.length,
          "candidates",
          Math.round(performance.now() - start),
          "ms",
        );
        hits.push(...rows);
      }
    report(hits);
  } finally {
    scanner.dispose();
  }
}
