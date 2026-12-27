/**
 * Station drafts in developer mode (#876): pure editing commands, live-ID protection,
 * validation against `stationPlanErrors`, reversible undo steps, and semantic diffs.
 * Safe edits: room details/glass, non-service fixtures, and passable rooms/doors.
 * IDs referenced by live rows, shops, posts, or station services can never be renamed
 * or removed.
 */
import { workFault, workSize } from "./station-work";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  hasDockingControl,
  stationPlanErrors,
  type StationAccess,
  type StationDoor,
  type StationDoorKind,
  type StationFixture,
  type StationJoint,
  type StationOuterEdge,
  type StationPlan,
  type StationPoint,
  type StationRect,
  type StationRoom,
  type StationWing,
} from "@sidereal/content/station-plan";
import type { Crane, Gantry } from "@sidereal/content/gantry";
import { stationPeople } from "@sidereal/content/station-posts";
import {
  shippedStationServices,
  stationServiceFixtures,
} from "@sidereal/content/station-services";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import type { StationFurnishRow } from "@sidereal/content/station-furnish";
import type { DraftChange, DraftDetail, DraftProblem } from "./developer-draft";
import { stableStringify } from "./layout-geometry";
import {
  DEVELOPER_STATION_REVISION_BASE,
  STATION_ID,
} from "./station-blueprint";
import {
  furnitureFaults,
  furnitureNeeded,
  readFurnitureRows,
  roomRows,
  standingInRoom,
  withRoomFurniture,
} from "./station-dress";
import {
  CRANE_NAMES,
  overheadFaults,
  readRoomOverhead,
  roomOverhead,
  withRoomOverhead,
  type RoomOverhead,
} from "./overhead-place";
import { outsideFaults } from "./station-place";
import {
  fitWings,
  isAddedWing,
  PASSAGE_M,
  passageFaults,
  WING_TURN,
  wingFrame,
  WINGS_MOST,
  wingTurn,
  type PlacedWing,
} from "./station-wings";

export * from "./station-blueprint";

export function formatStationRevision(revision: number): string {
  if (revision >= DEVELOPER_STATION_REVISION_BASE) {
    return `Dev rev ${revision - DEVELOPER_STATION_REVISION_BASE}`;
  }
  return `Shipped rev ${revision}`;
}

export function stationFixtureKindLabel(kind: string): string {
  if (kind === "power-console") return "Power console";
  if (kind.startsWith("equipment:")) {
    const rest = kind.slice("equipment:".length).replace(/[-_]+/g, " ").trim();
    return rest ? rest[0]!.toUpperCase() + rest.slice(1) : "Station equipment";
  }
  const clean = kind.replace(/[-_]+/g, " ").trim();
  return clean ? clean[0]!.toUpperCase() + clean.slice(1) : "Prop";
}

/** A new wing is called after the room that its passage leads to. */
export function stationWingName(plan: StationPlan, id: string): string {
  if (!isAddedWing({ id })) return id[0]!.toUpperCase() + id.slice(1);
  const to = plan.joints.find((j) => j.b.wing === id)?.b.room;
  return plan.rooms.find((r) => r.id === to)?.name ?? "New wing";
}

export function stationDoorName(plan: StationPlan, door: StationDoor): string {
  const a = plan.rooms.find((r) => r.id === door.a)?.name ?? door.a;
  const b = plan.rooms.find((r) => r.id === door.b)?.name ?? door.b;
  return `${a} ↔ ${b}`;
}

/** Turns low-level `stationPlanErrors` messages into plain words using room names. */
export function plainStationPlanError(plan: StationPlan, raw: string): string {
  const rooms = new Map(plan.rooms.map((r) => [r.id, r]));
  const doors = new Map(plan.doors.map((d) => [d.id, d]));
  const fixtures = new Map(plan.fixtures.map((f) => [f.id, f]));
  const links = new Map(plan.links.map((l) => [l.id, l]));
  const roomText = (id: string) => {
    const r = rooms.get(id);
    return r ? `Room "${r.name}"` : `Room "${id}"`;
  };
  const doorText = (id: string) => {
    const d = doors.get(id);
    return d ? `Door between ${stationDoorName(plan, d)}` : `Door "${id}"`;
  };
  const fixText = (id: string) => {
    const f = fixtures.get(id);
    if (!f) return `Prop "${id}"`;
    const kind = stationFixtureKindLabel(f.kind);
    return f.text ? `${kind} "${f.text}"` : kind;
  };
  const linkText = (id: string) => {
    const l = links.get(id);
    return l ? (l.kind === "stair" ? "Stairs" : "Lift") : `Link "${id}"`;
  };

  let m = /^(\S+) overlaps (\S+)$/.exec(raw);
  if (m) return `${roomText(m[1]!)} overlaps ${roomText(m[2]!)}`;

  m = /^(\S+) is off the 1 m grid$/.exec(raw);
  if (m) return `${roomText(m[1]!)} must stay on the 1 m grid`;

  m = /^(\S+) has a glass roof under another room$/.exec(raw);
  if (m)
    return `${roomText(m[1]!)} cannot have a glass roof under an upper room`;

  m = /^(\S+) has glass on side ([nesw]) without space there$/.exec(raw);
  if (m) {
    const side =
      { n: "north", e: "east", s: "south", w: "west" }[m[2]!] ?? m[2]!;
    return `${roomText(m[1]!)} has glass on its ${side} wall where another room sits`;
  }

  m = /^(\S+) is not on the wall its rooms share$/.exec(raw);
  if (m)
    return `${doorText(m[1]!)} no longer sits on the wall between its two rooms`;

  m = /^(\S+) joins rooms that are not on its deck$/.exec(raw);
  if (m) return `${doorText(m[1]!)} must join two rooms on the same deck`;

  m = /^(\S+) is outside (\S+)$/.exec(raw);
  if (m) return `${fixText(m[1]!)} would fall outside ${roomText(m[2]!)}`;

  m = /^(\S+) opens onto no floor at deck (\d+)$/.exec(raw);
  if (m)
    return `${linkText(m[1]!)} would open onto empty space on deck ${m[2]!}`;

  m = /^(\S+) has no way on or off at deck (\d+)$/.exec(raw);
  if (m)
    return `${linkText(m[1]!)} needs room to step on and off on deck ${m[2]!}`;

  const over = [...(plan.gantries ?? []), ...(plan.cranes ?? [])],
    overText = (id: string) =>
      over.some((v) => v.id === id && "kind" in v) ? "The crane" : "The gantry";
  m = /^(\S+) leaves its room$/.exec(raw);
  if (m) return `${overText(m[1]!)} would stand outside its room`;

  m = /^nobody gets up to (\S+)$/.exec(raw);
  if (m) return "A gantry needs stairs or a ladder";

  if (/^\S+ joins a missing room$/.test(raw))
    return "The passage to another wing begins in this room";

  m = /^(\S+) is in a missing room$/.exec(raw);
  if (m) return `${fixText(m[1]!)} has no room under it`;

  return raw;
}

export type StationRoomPatch = Partial<
  Pick<
    StationRoom,
    | "name"
    | "code"
    | "district"
    | "access"
    | "entries"
    | "lockers"
    | "computers"
    | "lockGrade"
    | "jobId"
    | "questId"
    | "lineM"
    | "factionId"
    | "glassMode"
    | "outer"
    | "roof"
    | "rect"
  >
> & { area?: StationRoom["area"] | null };
export type StationDoorPatch = Partial<
  Pick<StationDoor, "kind" | "width" | "glazed" | "at" | "axis">
>;
export type StationFixturePatch = Partial<
  Pick<
    StationFixture,
    "at" | "rotationDeg" | "text" | "icon" | "color" | "room" | "deck" | "wing"
  >
>;

export type StationCommand =
  | {
      readonly do: "set-room";
      readonly id: string;
      readonly patch: StationRoomPatch;
    }
  | { readonly do: "add-room"; readonly room: StationRoom }
  | { readonly do: "remove-room"; readonly id: string }
  | {
      readonly do: "set-door";
      readonly id: string;
      readonly patch: StationDoorPatch;
    }
  | { readonly do: "add-door"; readonly door: StationDoor }
  | { readonly do: "remove-door"; readonly id: string }
  | { readonly do: "add-fixture"; readonly fixture: StationFixture }
  | {
      readonly do: "set-fixture";
      readonly id: string;
      readonly patch: StationFixturePatch;
    }
  | { readonly do: "remove-fixture"; readonly id: string }
  /** A wing with its first room and the passage to it. */
  | ({ readonly do: "add-wing" } & PlacedWing)
  /** Only one that has nothing but its first room left. */
  | { readonly do: "remove-wing"; readonly id: string }
  /** Degrees against straight on. */
  | {
      readonly do: "turn-wing";
      readonly id: string;
      readonly turnDeg: number;
      /** Where it stood, to take a turn back after its room was changed. */
      readonly origin?: StationPoint;
    }
  /** The services of the station itself. */
  | { readonly do: "set-services"; readonly dockingControl: boolean }
  /** All furniture of a room at once. `null`: what ships with the plan. */
  | {
      readonly do: "set-furniture";
      readonly room: string;
      readonly rows: readonly StationFurnishRow[] | null;
    }
  /** All gantries and cranes of a room at once (#1823). */
  | {
      readonly do: "set-overhead";
      readonly room: string;
      readonly overhead: RoomOverhead;
    };

export type StationDraftChange = DraftChange<StationPlan, StationCommand>;
export type StationDraftDetail = DraftDetail<StationPlan>;

const ID_RE = STATION_ID;
const DOOR_KINDS: readonly StationDoorKind[] = [
  "arch",
  "window",
  "counter",
  "glass",
  "sliding",
  "staff",
  "cargo",
  "blast",
  "airlock",
];
const ACCESS_VALUES: readonly StationAccess[] = ["public", "staff"];

export const isServiceFixture = (
  fixture: Pick<StationFixture, "kind">,
): boolean =>
  fixture.kind === "power-console" || fixture.kind.startsWith("equipment:");

/** IDs that live database rows, services, shops, or station posts depend on. */
export interface ProtectedStationIds {
  readonly rooms: ReadonlySet<string>;
  readonly doors: ReadonlySet<string>;
  readonly fixtures: ReadonlySet<string>;
}

export function stationProtectedIds(
  plan: StationPlan,
  baseline?: StationPlan,
): ProtectedStationIds {
  const ref = baseline ?? plan;
  const rooms = new Set<string>();
  const doors = new Set<string>();
  const fixtures = new Set<string>();

  const existingRooms = new Set(ref.rooms.map((r) => r.id));
  const existingFixtures = new Set(ref.fixtures.map((f) => f.id));
  const addRoom = (id: string | undefined) => {
    if (id && existingRooms.has(id)) rooms.add(id);
  };
  const addFixture = (id: string | undefined) => {
    if (id && existingFixtures.has(id)) fixtures.add(id);
  };

  for (const b of ref.berths) addRoom(b.room);
  for (const l of ref.links) {
    for (const s of l.stops) addRoom(s.room);
  }
  for (const j of ref.joints) {
    addRoom(j.a.room);
    addRoom(j.b.room);
  }
  for (const cb of ref.cargoBays ?? []) {
    addRoom(cb.store.room);
  }
  for (const d of ref.doors) doors.add(d.id);
  for (const f of ref.fixtures) {
    if (isServiceFixture(f)) {
      addFixture(f.id);
      addRoom(f.room);
    }
  }
  for (const shop of STATION_SHOPS) {
    if (shop.planId !== ref.id) continue;
    if ("room" in shop.place) addRoom(shop.place.room);
    if ("fixture" in shop.place) addFixture(shop.place.fixture);
  }
  for (const post of stationPeople(ref).posts) {
    for (const stop of post.round?.stops ?? [post.place])
      if ("seat" in stop) addRoom(stop.seat.split("/")[0]);
  }
  const services = shippedStationServices(ref.id);
  if (services) {
    for (const sec of services.sections) {
      for (const r of sec.rooms) addRoom(r);
    }
    for (const n of services.nodes) addRoom(n.room);
    for (const eq of services.equipment) addRoom(eq.room);
    for (const c of services.consoles) addRoom(c.room);
    for (const r of Object.keys(services.roomLoadKw)) addRoom(r);
    for (const sf of stationServiceFixtures(services)) {
      addFixture(sf.id);
      addRoom(sf.room);
    }
  }
  return { rooms, doors, fixtures };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const isPoint = (v: unknown): v is StationPoint =>
  Array.isArray(v) &&
  v.length === 2 &&
  typeof v[0] === "number" &&
  Number.isFinite(v[0]) &&
  typeof v[1] === "number" &&
  Number.isFinite(v[1]);
const isRect = (v: unknown): v is StationRect =>
  Array.isArray(v) &&
  v.length === 4 &&
  v.every((n) => typeof n === "number" && Number.isFinite(n)) &&
  v[2] > v[0] &&
  v[3] > v[1];

export function canonicalStationPlanJson(plan: StationPlan): string {
  return stableStringify(plan);
}

/** Revision-independent SHA-256 of a station plan's geometry and metadata. */
export function stationPlanHash(plan: StationPlan): string {
  const normalized: StationPlan = { ...plan, revision: 0 };
  return bytesToHex(
    sha256(new TextEncoder().encode(stableStringify(normalized))),
  );
}

const checked = new WeakMap<
  StationPlan,
  { readonly baseline?: StationPlan; readonly problems: DraftProblem[] }
>();
/** Validates a station plan against `stationPlanErrors`, protected live-row IDs, and the rules for
 * the rooms that differ from the baseline: their furniture, and what lies before their walls. */
export function validateStationDraft(
  plan: StationPlan,
  baseline?: StationPlan,
): DraftProblem[] {
  const known = checked.get(plan);
  if (known && known.baseline === baseline) return known.problems;
  const problems = findProblems(plan, baseline);
  checked.set(plan, { baseline, problems });
  return problems;
}
function findProblems(
  plan: StationPlan,
  baseline?: StationPlan,
): DraftProblem[] {
  const out: DraftProblem[] = stationPlanErrors(plan).map((raw, idx) => ({
    code: `station-plan-${idx}`,
    text: plainStationPlanError(plan, raw),
    severity: "error",
  }));
  if (!out.length)
    for (const f of plan.fixtures) {
      if (f.connection === undefined && !f.kind.startsWith("work-")) continue;
      const text = workFault(plan, f);
      if (text)
        out.push({
          code: "work-connection",
          text,
          piece: f.id,
          severity: "error",
        });
    }
  if (baseline) {
    const prot = stationProtectedIds(plan, baseline);
    const roomIds = new Set(plan.rooms.map((r) => r.id));
    const doorIds = new Set(plan.doors.map((d) => d.id));
    const fixtureIds = new Set(plan.fixtures.map((f) => f.id));
    for (const id of prot.rooms) {
      if (!roomIds.has(id)) {
        out.push({
          code: "protected-room-missing",
          text: `Protected room "${id}" is referenced by live rows or services and cannot be removed or renamed`,
          piece: id,
          severity: "error",
        });
      }
    }
    for (const id of prot.doors) {
      if (!doorIds.has(id)) {
        out.push({
          code: "protected-door-missing",
          text: `Protected door "${id}" is referenced by live door state and cannot be removed or renamed`,
          piece: id,
          severity: "error",
        });
      }
    }
    for (const id of prot.fixtures) {
      if (!fixtureIds.has(id)) {
        out.push({
          code: "protected-fixture-missing",
          text: `Service fixture "${id}" is owned by station services and cannot be removed or renamed`,
          piece: id,
          severity: "error",
        });
      }
    }
    if (!out.length)
      for (const { key, text, piece } of passageFaults(plan))
        out.push({ code: key, text, piece, severity: "error" });
    if (!out.length)
      for (const room of plan.rooms) {
        const old = baseline.rooms.find((r) => r.id === room.id);
        if (old && sameRoom(baseline, plan, old, room)) continue;
        const had = new Set(
          (old ? roomFaults(baseline, old) : []).map((f) => f.key),
        );
        for (const { key, text } of roomFaults(plan, room))
          if (!had.has(key))
            out.push({ code: key, text, piece: room.id, severity: "error" });
      }
  }
  return out;
}

const roomFaults = (plan: StationPlan, room: StationRoom) => [
  ...outsideFaults(plan, room),
  ...furnitureFaults(plan, room),
  ...overheadFaults(plan, room, standingInRoom(plan, room.id)),
];
/** Nothing about the room itself, its doors, fixtures and furniture was changed. */
function sameRoom(
  a: StationPlan,
  b: StationPlan,
  was: StationRoom,
  now: StationRoom,
) {
  const of = (plan: StationPlan, room: StationRoom) =>
    stableStringify([
      room.rect,
      // The wings that ship with the station never move; a new one brings new rooms.
      plan.doors.filter((d) => d.a === room.id || d.b === room.id),
      plan.fixtures.filter((f) => f.room === room.id),
      roomOverhead(plan, room.id),
    ]);
  return (
    roomRows(a, was.id) === roomRows(b, now.id) && of(a, was) === of(b, now)
  );
}

function readOuterEdges(raw: unknown): StationOuterEdge[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw new Error("outer must be a list");
  return raw.map((edge) => {
    if (
      !isRecord(edge) ||
      !["n", "e", "s", "w"].includes(String(edge.side)) ||
      edge.skin !== "glass"
    )
      throw new Error("Invalid outer glass edge");
    const out: StationOuterEdge = {
      side: edge.side as StationOuterEdge["side"],
      skin: "glass",
    };
    if (edge.from !== undefined) {
      if (typeof edge.from !== "number" || !Number.isFinite(edge.from))
        throw new Error("Invalid outer edge start");
      out.from = edge.from;
    }
    if (edge.to !== undefined) {
      if (typeof edge.to !== "number" || !Number.isFinite(edge.to))
        throw new Error("Invalid outer edge end");
      out.to = edge.to;
    }
    return out;
  });
}

/** The furthest that the middle of a wing can be from that of the station, metres. */
const WING_FAR_M = 2000;
const isWingOrigin = (v: unknown): v is StationPoint =>
  isPoint(v) && v.every((n) => Math.abs(n) <= WING_FAR_M);
function readWing(raw: Record<string, unknown>): PlacedWing {
  const { wing: w, joint: j } = raw,
    [added] = readStationCommands([{ do: "add-room", room: raw.room }]),
    room = added?.do === "add-room" ? added.room : undefined;
  if (
    !room ||
    !isRecord(w) ||
    typeof w.id !== "string" ||
    !isAddedWing({ id: w.id }) ||
    room.wing !== w.id ||
    !isWingOrigin(w.origin) ||
    typeof w.angleDeg !== "number" ||
    !(Math.abs(w.angleDeg) <= 360)
  )
    throw new Error("Invalid new wing");
  const end = (v: unknown) => {
    if (
      !isRecord(v) ||
      typeof v.wing !== "string" ||
      typeof v.room !== "string" ||
      !isPoint(v.at)
    )
      throw new Error("Invalid passage");
    return {
      ...{ wing: v.wing, room: v.room },
      at: [v.at[0], v.at[1]] as StationPoint,
    };
  };
  if (
    !isRecord(j) ||
    typeof j.id !== "string" ||
    !ID_RE.test(j.id) ||
    j.width !== PASSAGE_M
  )
    throw new Error("Invalid passage");
  const joint: StationJoint = {
    ...{ id: j.id, deck: room.deck, width: PASSAGE_M },
    ...{ a: end(j.a), b: end(j.b) },
  };
  if (joint.b.wing !== w.id || joint.b.room !== room.id)
    throw new Error("The passage must lead into the new wing");
  const wing: StationWing = {
    ...{ id: w.id, shape: "rect" },
    ...{ origin: [w.origin[0], w.origin[1]], angleDeg: w.angleDeg },
    ...{ bounds: [...room.rect], decks: [room.deck] },
    ...(typeof w.factionId === "string" && w.factionId
      ? { factionId: w.factionId }
      : {}),
  };
  return { wing, room, joint };
}

export function readStationCommands(raw: unknown): StationCommand[] {
  if (!Array.isArray(raw) || raw.length === 0)
    throw new Error("Expected at least one station command");
  if (raw.length > 64) throw new Error("Too many station commands in one step");
  return raw.map((item): StationCommand => {
    if (!isRecord(item) || typeof item.do !== "string")
      throw new Error("Invalid station command");
    switch (item.do) {
      case "set-room": {
        if (typeof item.id !== "string" || !ID_RE.test(item.id))
          throw new Error("Invalid room id");
        if (!isRecord(item.patch)) throw new Error("Invalid room patch");
        const p = item.patch;
        const patch: StationRoomPatch = {};
        if ("name" in p) {
          if (typeof p.name !== "string" || !p.name.trim())
            throw new Error("Room name cannot be empty");
          patch.name = p.name.trim().slice(0, 64);
        }
        if ("code" in p) {
          if (typeof p.code !== "string" || !p.code.trim())
            throw new Error("Room code cannot be empty");
          patch.code = p.code.trim().slice(0, 24);
        }
        if ("district" in p) {
          if (typeof p.district !== "string" || !p.district.trim())
            throw new Error("Invalid district");
          patch.district = p.district.trim();
        }
        if ("area" in p && p.area === null) patch.area = null;
        else if ("area" in p && p.area !== undefined) {
          if (
            p.area !== "public" &&
            p.area !== "private" &&
            p.area !== "restricted"
          )
            throw new Error("Invalid room area");
          patch.area = p.area;
        }
        if ("entries" in p && p.entries !== undefined) {
          if (!isRecord(p.entries) || Object.keys(p.entries).length > 128)
            throw new Error("Invalid lock methods");
          patch.entries = {};
          for (const [id, c] of Object.entries(p.entries)) {
            if (
              !/^[a-z0-9][a-z0-9._\/-]{1,100}$/.test(id) ||
              !isRecord(c) ||
              typeof c.method !== "string" ||
              !["All", "Credentials", "Tools", "Rights"].includes(c.method) ||
              (c.grade !== undefined &&
                (typeof c.grade !== "number" ||
                  !Number.isInteger(c.grade) ||
                  c.grade < 1 ||
                  c.grade > 4))
            )
              throw new Error("Invalid lock method");
            patch.entries[id] = {
              method: c.method,
              ...(typeof c.grade === "number" && { grade: c.grade }),
            };
          }
        }
        if ("lockers" in p && p.lockers !== undefined) {
          if (!isRecord(p.lockers) || Object.keys(p.lockers).length > 64)
            throw new Error("Invalid lockers");
          patch.lockers = {};
          for (const [id, c] of Object.entries(p.lockers)) {
            if (
              !/^[a-z0-9_-]+\/locker\.[a-z0-9._-]{1,80}$/.test(id) ||
              !isRecord(c) ||
              typeof c.grade !== "number" ||
              !Number.isInteger(c.grade) ||
              c.grade < 1 ||
              c.grade > 5 ||
              typeof c.stock !== "string" ||
              !["tool", "sidearm", "medical", "ammo"].includes(c.stock)
            )
              throw new Error("Invalid locker");
            patch.lockers[id] = { grade: c.grade, stock: c.stock };
          }
        }
        if ("computers" in p && p.computers !== undefined) {
          if (!isRecord(p.computers) || Object.keys(p.computers).length > 64)
            throw new Error("Invalid terminals");
          patch.computers = {};
          for (const [id, c] of Object.entries(p.computers)) {
            if (
              !/^[a-z0-9_-]+\/[a-z0-9._-]{1,80}$/.test(id) ||
              !isRecord(c) ||
              typeof c.grade !== "number" ||
              !Number.isInteger(c.grade) ||
              c.grade < 1 ||
              c.grade > 4 ||
              typeof c.controls !== "string" ||
              !["All", "Doors", "Systems", "Messages"].includes(c.controls)
            )
              throw new Error("Invalid terminal");
            patch.computers[id] = { grade: c.grade, controls: c.controls };
          }
        }
        if ("lockGrade" in p && p.lockGrade !== undefined) {
          if (
            typeof p.lockGrade !== "number" ||
            !Number.isInteger(p.lockGrade) ||
            p.lockGrade < 1 ||
            p.lockGrade > 5
          )
            throw new Error("Invalid lock grade");
          patch.lockGrade = p.lockGrade;
        }
        for (const k of ["jobId", "questId"] as const)
          if (k in p && p[k] !== undefined) {
            const v = p[k];
            if (typeof v !== "string" || !/^[a-z0-9:_-]{0,80}$/.test(v))
              throw new Error("Invalid pass source");
            patch[k] = v;
          }
        if ("lineM" in p && p.lineM !== undefined) {
          if (
            typeof p.lineM !== "number" ||
            !Number.isFinite(p.lineM) ||
            p.lineM < 1 ||
            p.lineM > 4
          )
            throw new Error("The line must be 1 to 4 metres inside");
          patch.lineM = p.lineM;
        }
        if ("access" in p) {
          if (!ACCESS_VALUES.includes(p.access as StationAccess))
            throw new Error("Room access must be public or staff");
          patch.access = p.access as StationAccess;
        }
        if ("factionId" in p) {
          if (p.factionId !== undefined && typeof p.factionId !== "string")
            throw new Error("Invalid factionId");
          patch.factionId = p.factionId || undefined;
        }
        if ("glassMode" in p) {
          if (
            p.glassMode !== undefined &&
            p.glassMode !== "glow" &&
            p.glassMode !== "open"
          )
            throw new Error("glassMode must be glow or open");
          patch.glassMode = p.glassMode;
        }
        if ("roof" in p) {
          if (p.roof !== undefined && p.roof !== "glass")
            throw new Error("roof must be glass or unset");
          patch.roof = p.roof;
        }
        if ("outer" in p) patch.outer = readOuterEdges(p.outer);
        if ("rect" in p) {
          if (!isRect(p.rect) || p.rect.some((n) => !Number.isInteger(n)))
            throw new Error("Room rect must be whole metres");
          patch.rect = [p.rect[0], p.rect[1], p.rect[2], p.rect[3]];
        }
        return { do: "set-room", id: item.id, patch };
      }
      case "add-room": {
        const r = item.room;
        if (
          !isRecord(r) ||
          typeof r.id !== "string" ||
          !ID_RE.test(r.id) ||
          typeof r.wing !== "string" ||
          typeof r.deck !== "number" ||
          !Number.isInteger(r.deck) ||
          !isRect(r.rect) ||
          typeof r.district !== "string" ||
          typeof r.name !== "string" ||
          !r.name.trim() ||
          typeof r.code !== "string" ||
          !r.code.trim() ||
          !ACCESS_VALUES.includes(r.access as StationAccess)
        )
          throw new Error("Invalid new room");
        return {
          do: "add-room",
          room: {
            id: r.id,
            wing: r.wing,
            deck: r.deck,
            rect: [r.rect[0], r.rect[1], r.rect[2], r.rect[3]],
            kind: r.kind === "bay" || r.kind === "void" ? r.kind : "room",
            district: r.district,
            name: r.name.trim().slice(0, 64),
            code: r.code.trim().slice(0, 24),
            access: r.access as StationAccess,
            storeys:
              typeof r.storeys === "number" && r.storeys >= 1 ? r.storeys : 1,
            ...(typeof r.factionId === "string" && r.factionId
              ? { factionId: r.factionId }
              : {}),
            ...(r.roof === "glass" ? { roof: "glass" as const } : {}),
            ...(r.glassMode === "open" || r.glassMode === "glow"
              ? { glassMode: r.glassMode }
              : {}),
            ...(r.floor === "patched" ? { floor: "patched" as const } : {}),
            ...(r.outer !== undefined
              ? { outer: readOuterEdges(r.outer) }
              : {}),
          },
        };
      }
      case "remove-room":
        if (typeof item.id !== "string" || !ID_RE.test(item.id))
          throw new Error("Invalid room id");
        return { do: "remove-room", id: item.id };
      case "set-door": {
        if (typeof item.id !== "string" || !ID_RE.test(item.id))
          throw new Error("Invalid door id");
        if (!isRecord(item.patch)) throw new Error("Invalid door patch");
        const p = item.patch;
        const patch: StationDoorPatch = {};
        if ("kind" in p) {
          if (!DOOR_KINDS.includes(p.kind as StationDoorKind))
            throw new Error("Invalid door kind");
          patch.kind = p.kind as StationDoorKind;
        }
        if ("width" in p) {
          if (typeof p.width !== "number" || p.width < 1 || p.width > 12)
            throw new Error("Door width must be between 1 and 12 m");
          patch.width = p.width;
        }
        if ("glazed" in p) patch.glazed = !!p.glazed;
        if ("at" in p) {
          if (!isPoint(p.at)) throw new Error("Invalid door position");
          patch.at = [p.at[0], p.at[1]];
        }
        if ("axis" in p) {
          if (p.axis !== "x" && p.axis !== "y")
            throw new Error("Door axis must be x or y");
          patch.axis = p.axis;
        }
        return { do: "set-door", id: item.id, patch };
      }
      case "add-door": {
        const d = item.door;
        if (
          !isRecord(d) ||
          typeof d.id !== "string" ||
          !ID_RE.test(d.id) ||
          typeof d.wing !== "string" ||
          typeof d.deck !== "number" ||
          !Number.isInteger(d.deck) ||
          typeof d.a !== "string" ||
          typeof d.b !== "string" ||
          (d.axis !== "x" && d.axis !== "y") ||
          !isPoint(d.at) ||
          typeof d.width !== "number" ||
          d.width < 1 ||
          !DOOR_KINDS.includes(d.kind as StationDoorKind)
        )
          throw new Error("Invalid new door");
        return {
          do: "add-door",
          door: {
            id: d.id,
            wing: d.wing,
            deck: d.deck,
            a: d.a,
            b: d.b,
            axis: d.axis,
            at: [d.at[0], d.at[1]],
            width: d.width,
            kind: d.kind as StationDoorKind,
            ...(d.glazed ? { glazed: true } : {}),
            ...(typeof d.chamber === "number" && d.chamber > 0
              ? { chamber: d.chamber }
              : {}),
          },
        };
      }
      case "remove-door":
        if (typeof item.id !== "string" || !ID_RE.test(item.id))
          throw new Error("Invalid door id");
        return { do: "remove-door", id: item.id };
      case "add-fixture": {
        const f = item.fixture;
        if (
          !isRecord(f) ||
          typeof f.id !== "string" ||
          !ID_RE.test(f.id) ||
          typeof f.wing !== "string" ||
          typeof f.deck !== "number" ||
          !Number.isInteger(f.deck) ||
          typeof f.room !== "string" ||
          typeof f.kind !== "string" ||
          !f.kind.trim() ||
          !isPoint(f.at) ||
          typeof f.rotationDeg !== "number" ||
          !Number.isFinite(f.rotationDeg)
        )
          throw new Error("Invalid new fixture");
        return {
          do: "add-fixture",
          fixture: {
            id: f.id,
            wing: f.wing,
            deck: f.deck,
            room: f.room,
            kind: f.kind.trim(),
            ...(typeof f.connection === "string" && {
              connection: f.connection,
            }),
            at: [f.at[0], f.at[1]],
            rotationDeg: f.rotationDeg,
            ...(typeof f.text === "string" && f.text
              ? { text: f.text.slice(0, 64) }
              : {}),
            ...(typeof f.icon === "string" && f.icon ? { icon: f.icon } : {}),
            ...(typeof f.color === "string" && f.color
              ? { color: f.color }
              : {}),
          },
        };
      }
      case "set-fixture": {
        if (typeof item.id !== "string" || !ID_RE.test(item.id))
          throw new Error("Invalid fixture id");
        if (!isRecord(item.patch)) throw new Error("Invalid fixture patch");
        const p = item.patch;
        const patch: StationFixturePatch = {};
        if ("at" in p) {
          if (!isPoint(p.at)) throw new Error("Invalid fixture position");
          patch.at = [p.at[0], p.at[1]];
        }
        if ("rotationDeg" in p) {
          if (
            typeof p.rotationDeg !== "number" ||
            !Number.isFinite(p.rotationDeg)
          )
            throw new Error("Invalid fixture rotation");
          patch.rotationDeg = p.rotationDeg;
        }
        if ("text" in p) {
          patch.text =
            typeof p.text === "string" && p.text.trim()
              ? p.text.trim().slice(0, 64)
              : undefined;
        }
        if ("icon" in p)
          patch.icon =
            typeof p.icon === "string" && p.icon.trim()
              ? p.icon.trim()
              : undefined;
        if ("color" in p)
          patch.color =
            typeof p.color === "string" && p.color.trim()
              ? p.color.trim()
              : undefined;
        if ("room" in p && typeof p.room === "string") patch.room = p.room;
        if ("wing" in p && typeof p.wing === "string") patch.wing = p.wing;
        if (
          "deck" in p &&
          typeof p.deck === "number" &&
          Number.isInteger(p.deck)
        )
          patch.deck = p.deck;
        return { do: "set-fixture", id: item.id, patch };
      }
      case "remove-fixture":
        if (typeof item.id !== "string" || !ID_RE.test(item.id))
          throw new Error("Invalid fixture id");
        return { do: "remove-fixture", id: item.id };
      case "add-wing":
        return { do: "add-wing", ...readWing(item) };
      case "remove-wing":
        if (typeof item.id !== "string" || !ID_RE.test(item.id))
          throw new Error("Invalid wing id");
        return { do: "remove-wing", id: item.id };
      case "turn-wing":
        if (typeof item.id !== "string" || !ID_RE.test(item.id))
          throw new Error("Invalid wing id");
        if (
          typeof item.turnDeg !== "number" ||
          !(item.turnDeg >= WING_TURN[0] && item.turnDeg <= WING_TURN[1])
        )
          throw new Error(`A wing turns by ${WING_TURN[1]} degrees at most`);
        if (item.origin !== undefined && !isWingOrigin(item.origin))
          throw new Error("Invalid place of a wing");
        return {
          ...{ do: "turn-wing", id: item.id, turnDeg: item.turnDeg },
          ...(item.origin ? { origin: item.origin } : {}),
        };
      case "set-services":
        if (typeof item.dockingControl !== "boolean")
          throw new Error("Docking control is on or off");
        return { do: "set-services", dockingControl: item.dockingControl };
      case "set-furniture":
        if (typeof item.room !== "string" || !ID_RE.test(item.room))
          throw new Error("Invalid room id");
        return {
          do: "set-furniture",
          room: item.room,
          rows: item.rows === null ? null : readFurnitureRows(item.rows),
        };
      case "set-overhead":
        if (typeof item.room !== "string" || !ID_RE.test(item.room))
          throw new Error("Invalid room id");
        return {
          do: "set-overhead",
          room: item.room,
          overhead: readRoomOverhead(item.overhead, item.room),
        };
      default:
        throw new Error(`Unknown station command "${item.do}"`);
    }
  });
}

function applyRoomPatch(
  room: StationRoom,
  patch: StationRoomPatch,
): StationRoom {
  const next: StationRoom = { ...room };
  if ("name" in patch && patch.name !== undefined) next.name = patch.name;
  if ("code" in patch && patch.code !== undefined) next.code = patch.code;
  if ("district" in patch && patch.district !== undefined)
    next.district = patch.district;
  if ("area" in patch) {
    if (patch.area) next.area = patch.area;
    else delete next.area;
  }
  if ("entries" in patch) next.entries = patch.entries;
  if ("lockers" in patch) next.lockers = patch.lockers;
  if ("computers" in patch) next.computers = patch.computers;
  if ("lockGrade" in patch) next.lockGrade = patch.lockGrade;
  for (const k of ["jobId", "questId"] as const)
    if (k in patch) next[k] = patch[k] || undefined;
  if ("lineM" in patch) {
    if (patch.lineM) next.lineM = patch.lineM;
    else delete next.lineM;
  }
  if ("access" in patch && patch.access !== undefined)
    next.access = patch.access;
  if ("rect" in patch && patch.rect !== undefined) next.rect = [...patch.rect];
  if ("factionId" in patch) {
    if (patch.factionId) next.factionId = patch.factionId;
    else delete next.factionId;
  }
  if ("glassMode" in patch) {
    if (patch.glassMode) next.glassMode = patch.glassMode;
    else delete next.glassMode;
  }
  if ("roof" in patch) {
    if (patch.roof) next.roof = patch.roof;
    else delete next.roof;
  }
  if ("outer" in patch) {
    if (patch.outer && patch.outer.length > 0)
      next.outer = patch.outer.map((e) => ({ ...e }));
    else delete next.outer;
  }
  return next;
}

function reverseRoomPatch(
  room: StationRoom,
  patch: StationRoomPatch,
): StationRoomPatch {
  const rev: StationRoomPatch = {};
  for (const k of Object.keys(patch) as (keyof StationRoomPatch)[]) {
    if (k === "rect") rev.rect = [...room.rect];
    else if (k === "outer")
      rev.outer = room.outer ? room.outer.map((e) => ({ ...e })) : undefined;
    else (rev as Record<string, unknown>)[k] = room[k];
  }
  return rev;
}

function applyDoorPatch(
  door: StationDoor,
  patch: StationDoorPatch,
): StationDoor {
  const next: StationDoor = { ...door };
  if ("kind" in patch && patch.kind !== undefined) next.kind = patch.kind;
  if ("width" in patch && patch.width !== undefined) next.width = patch.width;
  if ("axis" in patch && patch.axis !== undefined) next.axis = patch.axis;
  if ("at" in patch && patch.at !== undefined) next.at = [...patch.at];
  if ("glazed" in patch) {
    if (patch.glazed) next.glazed = true;
    else delete next.glazed;
  }
  return next;
}

function reverseDoorPatch(
  door: StationDoor,
  patch: StationDoorPatch,
): StationDoorPatch {
  const rev: StationDoorPatch = {};
  for (const k of Object.keys(patch) as (keyof StationDoorPatch)[]) {
    if (k === "at") rev.at = [...door.at];
    else (rev as Record<string, unknown>)[k] = door[k];
  }
  return rev;
}

function applyFixturePatch(
  fixture: StationFixture,
  patch: StationFixturePatch,
): StationFixture {
  const next: StationFixture = { ...fixture };
  if ("at" in patch && patch.at !== undefined) next.at = [...patch.at];
  if ("rotationDeg" in patch && patch.rotationDeg !== undefined)
    next.rotationDeg = patch.rotationDeg;
  if ("room" in patch && patch.room !== undefined) next.room = patch.room;
  if ("wing" in patch && patch.wing !== undefined) next.wing = patch.wing;
  if ("deck" in patch && patch.deck !== undefined) next.deck = patch.deck;
  for (const k of ["text", "icon", "color"] as const) {
    if (k in patch) {
      if (patch[k]) next[k] = patch[k];
      else delete next[k];
    }
  }
  return next;
}

function reverseFixturePatch(
  fixture: StationFixture,
  patch: StationFixturePatch,
): StationFixturePatch {
  const rev: StationFixturePatch = {};
  for (const k of Object.keys(patch) as (keyof StationFixturePatch)[]) {
    if (k === "at") rev.at = [...fixture.at];
    else (rev as Record<string, unknown>)[k] = fixture[k];
  }
  return rev;
}

export type StationEditResult =
  | {
      readonly ok: true;
      readonly document: StationPlan;
      readonly undo: StationCommand[];
      readonly problems: DraftProblem[];
    }
  | {
      readonly ok: false;
      readonly problems: DraftProblem[];
    };

/** Apply station commands immutably, guarding protected live IDs and validating with `stationPlanErrors`. */
export function editStation(
  before: StationPlan,
  commands: readonly StationCommand[],
  options: { readonly baseline?: StationPlan } = {},
): StationEditResult {
  const prot = stationProtectedIds(before, options.baseline ?? before);
  let wings = [...before.wings];
  let joints = [...before.joints];
  let rooms = [...before.rooms];
  let doors = [...before.doors];
  let fixtures = [...before.fixtures];
  let dockingControl = before.dockingControl;
  const furniture = new Map<string, readonly StationFurnishRow[] | undefined>();
  const overhead = new Map<string, RoomOverhead>();
  const undo: StationCommand[] = [];

  const reject = (text: string, piece?: string): StationEditResult => ({
    ok: false,
    problems: [
      { code: "station-edit-refused", text, piece, severity: "error" },
    ],
  });

  for (const cmd of commands) {
    switch (cmd.do) {
      case "set-room": {
        const idx = rooms.findIndex((r) => r.id === cmd.id);
        if (idx === -1)
          return reject(`Room "${cmd.id}" does not exist`, cmd.id);
        const old = rooms[idx]!;
        if (cmd.patch.rect) {
          const [x0, y0, x1, y1] = cmd.patch.rect;
          if (
            !Number.isInteger(x0) ||
            !Number.isInteger(y0) ||
            !Number.isInteger(x1) ||
            !Number.isInteger(y1)
          ) {
            return reject(
              `Room "${old.name}" edges must stay on the 1 m grid`,
              cmd.id,
            );
          }
          if (x1 - x0 < 2 || y1 - y0 < 2) {
            return reject(
              `Room "${old.name}" must be at least 2 × 2 m`,
              cmd.id,
            );
          }
          const wing = wings.find((w) => w.id === old.wing);
          if (
            wing &&
            !isAddedWing(wing) &&
            (x0 < wing.bounds[0] ||
              y0 < wing.bounds[1] ||
              x1 > wing.bounds[2] ||
              y1 > wing.bounds[3])
          ) {
            return reject(
              `Room "${old.name}" cannot extend outside wing bounds`,
              cmd.id,
            );
          }
        }
        if (
          cmd.patch.district &&
          !before.districts.some((d) => d.id === cmd.patch.district)
        )
          return reject(`Unknown district "${cmd.patch.district}"`, cmd.id);
        undo.unshift({
          do: "set-room",
          id: cmd.id,
          patch: reverseRoomPatch(old, cmd.patch),
        });
        rooms[idx] = applyRoomPatch(old, cmd.patch);
        break;
      }
      case "add-room": {
        if (rooms.some((r) => r.id === cmd.room.id))
          return reject(`Room "${cmd.room.id}" already exists`, cmd.room.id);
        if (!wings.some((w) => w.id === cmd.room.wing))
          return reject(`Unknown wing "${cmd.room.wing}"`, cmd.room.id);
        if (!before.districts.some((d) => d.id === cmd.room.district))
          return reject(`Unknown district "${cmd.room.district}"`, cmd.room.id);
        rooms.push({ ...cmd.room, rect: [...cmd.room.rect] });
        undo.unshift({ do: "remove-room", id: cmd.room.id });
        break;
      }
      case "remove-room": {
        const idx = rooms.findIndex((r) => r.id === cmd.id);
        if (idx === -1)
          return reject(`Room "${cmd.id}" does not exist`, cmd.id);
        if (prot.rooms.has(cmd.id))
          return reject(
            `Room "${cmd.id}" is referenced by live rows, shops, posts, or services and cannot be removed`,
            cmd.id,
          );
        const removed = rooms[idx]!;
        rooms = rooms.filter((r) => r.id !== cmd.id);
        undo.unshift({ do: "add-room", room: removed });
        break;
      }
      case "set-door": {
        const idx = doors.findIndex((d) => d.id === cmd.id);
        if (idx === -1)
          return reject(`Door "${cmd.id}" does not exist`, cmd.id);
        const old = doors[idx]!;
        undo.unshift({
          do: "set-door",
          id: cmd.id,
          patch: reverseDoorPatch(old, cmd.patch),
        });
        doors[idx] = applyDoorPatch(old, cmd.patch);
        break;
      }
      case "add-door": {
        if (doors.some((d) => d.id === cmd.door.id))
          return reject(`Door "${cmd.door.id}" already exists`, cmd.door.id);
        doors.push({ ...cmd.door, at: [...cmd.door.at] });
        undo.unshift({ do: "remove-door", id: cmd.door.id });
        break;
      }
      case "remove-door": {
        const idx = doors.findIndex((d) => d.id === cmd.id);
        if (idx === -1)
          return reject(`Door "${cmd.id}" does not exist`, cmd.id);
        if (prot.doors.has(cmd.id))
          return reject(
            `Door "${cmd.id}" is referenced by live door state and cannot be removed`,
            cmd.id,
          );
        const removed = doors[idx]!;
        doors = doors.filter((d) => d.id !== cmd.id);
        undo.unshift({ do: "add-door", door: removed });
        break;
      }
      case "add-fixture": {
        if (isServiceFixture(cmd.fixture))
          return reject(
            `Service fixture "${cmd.fixture.id}" must be edited through station services`,
            cmd.fixture.id,
          );
        if (fixtures.some((f) => f.id === cmd.fixture.id))
          return reject(
            `Fixture "${cmd.fixture.id}" already exists`,
            cmd.fixture.id,
          );
        const fixture: StationFixture = {
          ...cmd.fixture,
          at: [...cmd.fixture.at],
        };
        // The game reads the physical panel size for interaction and collision.
        if (
          fixture.connection &&
          (fixture.kind === "drill-panel" || fixture.kind === "supply-board")
        )
          fixture.size = workSize(fixture);
        fixtures.push(fixture);
        undo.unshift({ do: "remove-fixture", id: cmd.fixture.id });
        break;
      }
      case "set-fixture": {
        const idx = fixtures.findIndex((f) => f.id === cmd.id);
        if (idx === -1)
          return reject(`Fixture "${cmd.id}" does not exist`, cmd.id);
        const old = fixtures[idx]!;
        if (prot.fixtures.has(old.id) || isServiceFixture(old))
          return reject(
            `Service fixture "${old.id}" is owned by station services and cannot be edited here`,
            old.id,
          );
        undo.unshift({
          do: "set-fixture",
          id: cmd.id,
          patch: reverseFixturePatch(old, cmd.patch),
        });
        fixtures[idx] = applyFixturePatch(old, cmd.patch);
        break;
      }
      case "remove-fixture": {
        const idx = fixtures.findIndex((f) => f.id === cmd.id);
        if (idx === -1)
          return reject(`Fixture "${cmd.id}" does not exist`, cmd.id);
        const old = fixtures[idx]!;
        if (prot.fixtures.has(old.id) || isServiceFixture(old))
          return reject(
            `Service fixture "${old.id}" is owned by station services and cannot be removed`,
            old.id,
          );
        fixtures = fixtures.filter((f) => f.id !== cmd.id);
        undo.unshift({ do: "add-fixture", fixture: old });
        break;
      }
      case "add-wing": {
        const { wing, room, joint } = cmd;
        if (wings.some((w) => w.id === wing.id))
          return reject(`Wing "${wing.id}" already exists`, room.id);
        if (joints.some((j) => j.id === joint.id))
          return reject(`Passage "${joint.id}" already exists`, room.id);
        if (rooms.some((r) => r.id === room.id))
          return reject(`Room "${room.id}" already exists`, room.id);
        if (!before.districts.some((d) => d.id === room.district))
          return reject(`Unknown district "${room.district}"`, room.id);
        if (wings.filter(isAddedWing).length >= WINGS_MOST)
          return reject(`A station gets ${WINGS_MOST} new wings at most`);
        wings.push(wing);
        rooms.push(room);
        joints.push(joint);
        undo.unshift({ do: "remove-wing", id: wing.id });
        break;
      }
      case "remove-wing": {
        const wing = wings.find((w) => w.id === cmd.id);
        if (!wing) return reject(`Wing "${cmd.id}" does not exist`);
        const [room, ...others] = rooms.filter((r) => r.wing === wing.id),
          [joint, ...ways] = joints.filter(
            (j) => j.a.wing === wing.id || j.b.wing === wing.id,
          );
        if (!isAddedWing(wing) || (room && prot.rooms.has(room.id)))
          return reject("This wing belongs to the station and stays", room?.id);
        if (!room || !joint || others.length || ways.length)
          return reject(
            "Take away the other rooms and wings that hang on this one first",
            room?.id,
          );
        wings = wings.filter((w) => w !== wing);
        rooms = rooms.filter((r) => r !== room);
        joints = joints.filter((j) => j !== joint);
        undo.unshift({ do: "add-wing", wing, room, joint });
        break;
      }
      case "turn-wing": {
        const plan = { ...before, wings, joints, rooms },
          now = wingTurn(plan, cmd.id),
          wing = wings.find((w) => w.id === cmd.id);
        if (!wing) return reject(`Wing "${cmd.id}" does not exist`);
        const frame =
          now && isAddedWing(wing)
            ? wingFrame(plan, now.joint.a, now.to, cmd.turnDeg)
            : undefined;
        if (!frame)
          return reject(
            "Only a new wing with nothing behind it can turn",
            now?.joint.b.room,
          );
        wings = wings.map((w) =>
          w === wing
            ? { ...w, ...frame, origin: cmd.origin ?? frame.origin }
            : w,
        );
        undo.unshift({
          ...{ do: "turn-wing", id: cmd.id, turnDeg: now!.turnDeg },
          origin: wing.origin,
        });
        break;
      }
      case "set-services":
        undo.unshift({
          do: "set-services",
          dockingControl: hasDockingControl({ ...before, dockingControl }),
        });
        dockingControl = cmd.dockingControl;
        break;
      case "set-furniture": {
        const known = furniture.has(cmd.room)
          ? furniture.get(cmd.room)
          : before.furnish?.rooms[cmd.room];
        undo.unshift({
          do: "set-furniture",
          room: cmd.room,
          rows: known ?? null,
        });
        furniture.set(cmd.room, cmd.rows ?? undefined);
        break;
      }
      case "set-overhead": {
        const room = [...rooms, ...before.rooms].find((r) => r.id === cmd.room);
        if (!room) return reject(`Room "${cmd.room}" does not exist`, cmd.room);
        undo.unshift({
          do: "set-overhead",
          room: cmd.room,
          overhead: overhead.get(cmd.room) ?? roomOverhead(before, cmd.room),
        });
        const at = { wing: room.wing, deck: room.deck, room: room.id };
        overhead.set(cmd.room, {
          gantries: cmd.overhead.gantries.map((g) => ({ ...g, ...at })),
          cranes: cmd.overhead.cranes.map((c) => ({ ...c, ...at })),
        });
        break;
      }
    }
  }

  let next: StationPlan = {
    ...{ ...before, rooms, doors, fixtures, joints },
    wings: fitWings(wings, rooms),
    ...(dockingControl === undefined ? {} : { dockingControl }),
  };
  for (const [id, now] of overhead) next = withRoomOverhead(next, id, now);
  // What hangs on a wall and hides a print follows from the walls too.
  for (const room of rooms) {
    const old = before.rooms.find((r) => r.id === room.id),
      own = before.furnish?.rooms[room.id];
    if (
      own &&
      !furniture.has(room.id) &&
      old &&
      stableStringify(old.rect) !== stableStringify(room.rect)
    )
      furniture.set(room.id, own);
  }
  for (const [id, rows] of furniture) {
    const room =
      rooms.find((r) => r.id === id) ?? before.rooms.find((r) => r.id === id);
    if (!room) return reject(`Room "${id}" does not exist`, id);
    next = withRoomFurniture(
      next,
      room,
      rooms.includes(room) ? rows : undefined,
    );
  }
  const errors = validateStationDraft(next, options.baseline ?? before),
    // Only what a step makes worse is refused.
    had = errors.length
      ? new Set(
          validateStationDraft(before, options.baseline).map((p) => p.text),
        )
      : undefined,
    problems = errors.filter((p) => !had!.has(p.text));
  if (problems.length) return { ok: false, problems };
  for (const [id] of furniture) {
    const needed =
      rooms.some((r) => r.id === id) && furnitureNeeded(before, next, id);
    if (needed) return reject(needed, id);
  }
  return { ok: true, document: next, undo, problems: [] };
}

export function stationStepWords(
  before: StationPlan,
  commands: readonly StationCommand[],
): string {
  const words = commands.map((c) => {
    switch (c.do) {
      case "set-room": {
        const r = before.rooms.find((x) => x.id === c.id);
        return `Updated room ${r?.name ?? c.id}`;
      }
      case "add-room":
        return `Added room ${c.room.name}`;
      case "remove-room": {
        const r = before.rooms.find((x) => x.id === c.id);
        return `Removed room ${r?.name ?? c.id}`;
      }
      case "set-door":
        return `Updated door ${c.id}`;
      case "add-door":
        return `Added door ${c.door.id}`;
      case "remove-door":
        return `Removed door ${c.id}`;
      case "add-fixture":
        return `Added fixture ${c.fixture.text || c.fixture.id}`;
      case "set-fixture": {
        const f = before.fixtures.find((x) => x.id === c.id);
        return `Updated fixture ${f?.text || c.id}`;
      }
      case "remove-fixture": {
        const f = before.fixtures.find((x) => x.id === c.id);
        return `Removed fixture ${f?.text || c.id}`;
      }
      case "add-wing":
        return "Added a wing";
      case "remove-wing":
        return "Removed a wing";
      case "turn-wing":
        return `Turned a wing to ${c.turnDeg}°`;
      case "set-services":
        return `Docking control ${c.dockingControl ? "on" : "off"}`;
      case "set-furniture": {
        const name =
          before.rooms.find((r) => r.id === c.room)?.name ?? "the new room";
        return `${furnitureWords(roomRows(before, c.room), c.rows ?? []) || "Furniture"} in ${name}`;
      }
      case "set-overhead": {
        const name =
          before.rooms.find((r) => r.id === c.room)?.name ?? "the new room";
        return `Changed the gantries and cranes in ${name}`;
      }
    }
  });
  return words.length > 1
    ? `${words[0]} and ${words.length - 1} more`
    : (words[0] ?? "");
}

/** "2 moved, 1 more": what happened to the furniture of a room. */
export function furnitureWords(
  was: readonly StationFurnishRow[],
  now: readonly StationFurnishRow[],
): string {
  const left = new Map<string, number>(),
    names = new Map<string, number>(),
    count = (of: Map<string, number>, key: string, n: number) =>
      of.set(key, (of.get(key) ?? 0) + n);
  for (const row of was) {
    count(left, JSON.stringify(row), 1);
    count(names, row[0], -1);
  }
  let other = 0;
  for (const row of now) {
    const key = JSON.stringify(row),
      n = left.get(key) ?? 0;
    if (n) left.set(key, n - 1);
    else other++;
    count(names, row[0], 1);
  }
  let more = 0,
    fewer = 0;
  for (const n of names.values())
    if (n > 0) more += n;
    else fewer -= n;
  return [
    more && `${more} added`,
    fewer && `${fewer} removed`,
    other > more && `${other - more} moved`,
  ]
    .filter(Boolean)
    .join(", ");
}

export interface StationDiffEntry {
  readonly id: string;
  readonly group: string;
  readonly label: string;
  readonly before?: string;
  readonly after?: string;
}

export interface StationComparison {
  readonly changes: StationDiffEntry[];
  readonly lines: string[];
  readonly totalDiffs: number;
}

/** How much of a gantry there is, or what kind of crane. */
const overheadWords = (it: Gantry | Crane) =>
  "floors" in it
    ? `${it.floors.reduce((m2, [x0, y0, x1, y1]) => m2 + (x1 - x0) * (y1 - y0), 0)} m², ${it.heightM} m up`
    : CRANE_NAMES[it.kind];

export function stationComparison(
  before: StationPlan | undefined,
  after: StationPlan,
): StationComparison {
  if (!before) {
    return {
      changes: [
        {
          id: "new-station",
          group: "Station",
          label: "New station plan",
          after: `${after.name} (${after.rooms.length} rooms)`,
        },
      ],
      lines: [`Publishes ${after.name} as a new station plan revision`],
      totalDiffs: 1,
    };
  }
  const changes: StationDiffEntry[] = [];
  const lines: string[] = [];
  const had = hasDockingControl(before) ? "on" : "off",
    has = hasDockingControl(after) ? "on" : "off";
  if (had !== has) {
    changes.push({
      ...{ id: "docking-control", group: "Services" },
      ...{ label: "Docking control", before: had, after: has },
    });
    lines.push(`Turns docking control ${has}`);
  }

  for (const [kind, was, now] of [
    ["gantry", before.gantries, after.gantries],
    ["crane", before.cranes, after.cranes],
  ] as const) {
    const roomName = (id: string) =>
        [...after.rooms, ...before.rooms].find((r) => r.id === id)?.name ?? id,
      old = new Map((was ?? []).map((v) => [v.id, v])),
      next = new Map((now ?? []).map((v) => [v.id, v]));
    for (const v of [...next.values(), ...old.values()]) {
      const a = old.get(v.id),
        b = next.get(v.id);
      // One that is in both is looked at once.
      if (
        (a && b && v === a && a !== b) ||
        stableStringify(a ?? 0) === stableStringify(b ?? 0)
      )
        continue;
      const what = !a ? "Adds" : !b ? "Removes" : "Changes";
      changes.push({
        ...{ id: `${kind}:${v.id}`, group: "Gantries and cranes" },
        label: `${what} a ${kind} in ${roomName(v.room)}`,
        ...(a && { before: overheadWords(a) }),
        ...(b && { after: overheadWords(b) }),
      });
      lines.push(`${what} a ${kind} in ${roomName(v.room)}`);
    }
  }

  for (const wing of after.wings) {
    const was = before.wings.find((w) => w.id === wing.id),
      name = stationWingName(after, wing.id);
    if (!was) {
      changes.push({
        ...{ id: `wing-add:${wing.id}`, group: "Wings" },
        ...{ label: `Added ${name}`, after: `${wing.angleDeg}°` },
      });
      lines.push(`Adds ${name}, a wing at the end of a passage`);
    } else if (was.angleDeg !== wing.angleDeg) {
      changes.push({
        ...{ id: `wing-turn:${wing.id}`, group: "Wings", label: name },
        ...{ before: `${was.angleDeg}°`, after: `${wing.angleDeg}°` },
      });
      lines.push(`Turns ${name} from ${was.angleDeg}° to ${wing.angleDeg}°`);
    }
  }
  for (const wing of before.wings)
    if (!after.wings.some((w) => w.id === wing.id)) {
      const name = stationWingName(before, wing.id);
      changes.push({
        ...{ id: `wing-rem:${wing.id}`, group: "Wings" },
        label: `Removed ${name}`,
      });
      lines.push(`Removes ${name}`);
    }

  const oldRooms = new Map(before.rooms.map((r) => [r.id, r]));
  const newRooms = new Map(after.rooms.map((r) => [r.id, r]));
  for (const r of after.rooms) {
    const prev = oldRooms.get(r.id);
    if (!prev) {
      changes.push({
        id: `room-add:${r.id}`,
        group: "Rooms",
        label: `Added room ${r.name}`,
        after: `${r.code} · deck ${r.deck}`,
      });
      lines.push(`Adds room ${r.name} (${r.id}) on deck ${r.deck}`);
    } else if (stableStringify(prev) !== stableStringify(r)) {
      const details: string[] = [];
      if (prev.name !== r.name) details.push(`name ${prev.name} → ${r.name}`);
      if (prev.code !== r.code) details.push(`code ${prev.code} → ${r.code}`);
      if (prev.area !== r.area || prev.lineM !== r.lineM)
        details.push(`area ${r.area ?? r.access}, line at ${r.lineM ?? 2} m`);
      if (prev.access !== r.access)
        details.push(`access ${prev.access} → ${r.access}`);
      if (prev.roof !== r.roof)
        details.push(`roof ${prev.roof ?? "solid"} → ${r.roof ?? "solid"}`);
      if (prev.glassMode !== r.glassMode)
        details.push(
          `glass ${prev.glassMode ?? "glow"} → ${r.glassMode ?? "glow"}`,
        );
      if (stableStringify(prev.outer ?? []) !== stableStringify(r.outer ?? []))
        details.push("outer glass updated");
      if (stableStringify(prev.rect) !== stableStringify(r.rect))
        details.push("bounds updated");
      const summary = details.join(", ") || "updated";
      changes.push({
        id: `room-mod:${r.id}`,
        group: "Rooms",
        label: `Room ${r.name}`,
        before: prev.name,
        after: summary,
      });
      lines.push(`Updates room ${r.name}: ${summary}`);
    }
  }
  for (const r of before.rooms) {
    if (!newRooms.has(r.id)) {
      changes.push({
        id: `room-rem:${r.id}`,
        group: "Rooms",
        label: `Removed room ${r.name}`,
        before: `${r.code} · deck ${r.deck}`,
      });
      lines.push(`Removes room ${r.name} (${r.id})`);
    }
  }

  const oldDoors = new Map(before.doors.map((d) => [d.id, d]));
  const newDoors = new Map(after.doors.map((d) => [d.id, d]));
  for (const d of after.doors) {
    const prev = oldDoors.get(d.id);
    if (!prev) {
      changes.push({
        id: `door-add:${d.id}`,
        group: "Doors",
        label: `Added door ${stationDoorName(after, d)}`,
        after: `${d.kind} (${d.width} m)`,
      });
      lines.push(`Adds ${d.kind} door between ${stationDoorName(after, d)}`);
    } else if (stableStringify(prev) !== stableStringify(d)) {
      changes.push({
        id: `door-mod:${d.id}`,
        group: "Doors",
        label: `Door ${stationDoorName(after, d)}`,
        before: `${prev.kind} (${prev.width} m)`,
        after: `${d.kind} (${d.width} m)`,
      });
      lines.push(
        `Updates door ${stationDoorName(after, d)} (${prev.kind} → ${d.kind})`,
      );
    }
  }
  for (const d of before.doors) {
    if (!newDoors.has(d.id)) {
      changes.push({
        id: `door-rem:${d.id}`,
        group: "Doors",
        label: `Removed door ${stationDoorName(before, d)}`,
        before: `${d.kind} (${d.width} m)`,
      });
      lines.push(`Removes door ${stationDoorName(before, d)}`);
    }
  }

  for (const room of after.rooms) {
    const was = roomRows(before, room.id),
      now = roomRows(after, room.id),
      words = was === now ? "" : furnitureWords(was, now);
    if (!words) continue;
    changes.push({
      id: `furniture:${room.id}`,
      group: "Furniture",
      label: room.name,
      before: `${was.length} pieces`,
      after: words,
    });
    lines.push(`Furniture in ${room.name}: ${words}`);
  }

  const oldFix = new Map(before.fixtures.map((f) => [f.id, f]));
  const newFix = new Map(after.fixtures.map((f) => [f.id, f]));
  for (const f of after.fixtures) {
    const prev = oldFix.get(f.id);
    if (!prev) {
      changes.push({
        id: `fix-add:${f.id}`,
        group: "Fixtures",
        label: `Added ${f.text || f.id}`,
        after: `${f.kind} in ${f.room}`,
      });
      lines.push(`Adds fixture ${f.text || f.id} in ${f.room}`);
    } else if (stableStringify(prev) !== stableStringify(f)) {
      changes.push({
        id: `fix-mod:${f.id}`,
        group: "Fixtures",
        label: `Fixture ${f.text || f.id}`,
        before: `(${prev.at[0].toFixed(1)}, ${prev.at[1].toFixed(1)})`,
        after: `(${f.at[0].toFixed(1)}, ${f.at[1].toFixed(1)})${f.text !== prev.text ? ` · "${f.text ?? ""}"` : ""}`,
      });
      lines.push(`Updates fixture ${f.text || f.id}`);
    }
  }
  for (const f of before.fixtures) {
    if (!newFix.has(f.id)) {
      changes.push({
        id: `fix-rem:${f.id}`,
        group: "Fixtures",
        label: `Removed ${f.text || f.id}`,
        before: `${f.kind} in ${f.room}`,
      });
      lines.push(`Removes fixture ${f.text || f.id}`);
    }
  }

  return { changes, lines, totalDiffs: changes.length };
}
