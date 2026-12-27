/** The two arms of Nelcynda use the outpost's complete lift, lobby and private
 * hangar assembly. The second joins the pier where the large collar would be. */
import type { StationPlan } from "./station-plan";
import type { StationFurnish } from "./station-furnish";
import type { StationServices } from "./station-services";

const east = (id: string) =>
  id.replace("P1", "P2").replace(/^hangar-(way|lobby)$/, "$&-east");
const second = <T>(
  rows: T[],
  matches: (row: T) => boolean,
  copy: (row: T) => T,
) => [...rows, ...rows.filter(matches).map(copy)];
const pad = (row: { wing?: string }) => row.wing === "pad";

export function piratePort(base: StationPlan): StationPlan {
  const west = base.berths.find((b) => b.id === "P1")!;
  return {
    ...base,
    id: "nelcynda",
    revision: 1,
    name: "Nelcynda",
    screenTheme: "riftjack",
    dockingControl: true,
    districts: base.districts.map((d, i) => ({
      ...d,
      color: ["#ffad18", "#ff432b", "#ff7420"][i]!,
    })),
    wings: second(
      base.wings,
      (w) => w.id === "pad",
      (w) => ({
        ...w,
        id: "east-pad",
        origin: [69.326, 84.154] as [number, number],
        angleDeg: -118,
      }),
    ).map((w) => ({ ...w, factionId: "riftjack" })),
    joints: [
      ...base.joints,
      {
        id: "pier-pad",
        deck: 2,
        width: 5,
        a: { wing: "pier", room: "pier", at: [15, 16] },
        b: { wing: "east-pad", room: "hangar-lobby-east", at: [66, 20] },
      },
    ],
    rooms: second(base.rooms, pad, (r) => ({
      ...r,
      wing: "east-pad",
      id: east(r.id),
      name: east(r.name),
      code: r.code
        .replace(/1$/, "2")
        .replace("2-F6", "2-F7")
        .replace("B-F2", "B-F3"),
    })).map((r) => ({
      ...r,
      factionId: "riftjack",
      ...(["quay", "pier", "workshop"].includes(r.id)
        ? { floor: "patched" as const }
        : {}),
    })),
    doors: second(base.doors, pad, (d) => ({
      ...d,
      wing: "east-pad",
      id: east(d.id),
      a: east(d.a),
      b: east(d.b),
    })),
    links: second(base.links, pad, (l) => ({
      ...l,
      id: "hangar-lift-2",
      name: "Hangars P2",
      wing: "east-pad",
      stops: l.stops.map((s) => ({ ...s, room: east(s.room) })),
    })),
    berths: [
      ...base.berths.filter((b) => b.id !== "T2"),
      {
        ...west,
        wing: "east-pad",
        id: "P2",
        room: east(west.room),
        hangar: "own-hangar-P2",
        lane: "east",
      },
    ],
    lanes: base.lanes.map((l) =>
      l.id === "east"
        ? {
            ...l,
            points: [
              [179, 247.82],
              [109.05, 116.26],
            ],
          }
        : l,
    ),
    outside: base.outside?.map((o) =>
      o.lane === "east" ? { ...o, at: [194, 218] } : o,
    ),
    routes: second(base.routes, pad, (r) => ({
      ...r,
      id: r.id + "-east",
      wing: "east-pad",
    })),
    fixtures: [
      ...base.fixtures,
      {
        id: "workshop-light",
        wing: "core",
        deck: 2,
        room: "workshop",
        kind: "neon",
        at: [8.5, -5.7],
        rotationDeg: 180,
        text: "WORKSHOP  /  P1",
        icon: "crate",
        color: "#ff671d",
      },
    ],
  };
}
export function piratePower(base: StationServices): StationServices {
  return {
    ...base,
    planId: "nelcynda",
    planRevision: 1,
    sections: base.sections.map((s) =>
      s.id === "yard"
        ? {
            ...s,
            rooms: [
              ...s.rooms,
              ...s.rooms.filter((r) => east(r) !== r).map(east),
            ],
          }
        : s,
    ),
    roomLoadKw: {
      ...base.roomLoadKw,
      "pad-bay-P2": base.roomLoadKw!["pad-bay-P1"]!,
      "own-hangar-P2": base.roomLoadKw!["own-hangar-P1"]!,
    },
  };
}
export function pirateFurnish(base: StationFurnish): StationFurnish {
  const extend = <T>(rooms: Record<string, T>) => ({
    ...rooms,
    ...Object.fromEntries(
      Object.entries(rooms)
        .filter(([id]) => east(id) !== id)
        .map(([id, rows]) => [east(id), rows]),
    ),
  });
  return {
    ...base,
    plan: "nelcynda",
    revision: 1,
    rooms: extend(base.rooms),
    blockers: extend(base.blockers),
    high: extend(base.high),
    hung: extend(base.hung),
  };
}
