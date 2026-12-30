/**
 * Everything in space the player can select, by click, on the map or with the next-target button,
 * and what its window says. Only rows this client was sent: what the server hides is not in the
 * list. Every action is asked of the server again.
 */
import type { ObjectDetailsState } from "@sidereal/canvas-ui";
import type { ActionTipRow } from "@sidereal/canvas-ui/kit";
import {
  approachReadings,
  dockingChip,
  dockingKey,
  type DockingPanelState,
} from "@sidereal/canvas-ui/docking-panel";
import type { CommsContact } from "@sidereal/canvas-ui/comms-window";
import {
  rangeLabel,
  type TargetHint,
  type TargetReading,
  type TargetView,
} from "@sidereal/canvas-ui/target-window";
import {
  celestialAsset,
  portraitUrl,
} from "@sidereal/content/celestial-assets";
import {
  starKind,
  starRadiation,
  type StarTraits,
} from "@sidereal/content/stars";
import { gateLook, gateLookOfPlan } from "@sidereal/content/jump-gates";
import { drawnTimes } from "@sidereal/content/body-size";
import { prefabById } from "@sidereal/content/prefabs";
import { depotOf, NAMED_BODIES } from "@sidereal/content/star-systems";
import { CORE_UNFOLDING } from "@sidereal/content/own-station";
import { berthName, hasDockingControl } from "@sidereal/content/station-plan";
import { nameText } from "@sidereal/canvas-ui/kit";
import { materialBuyers, stationTrades } from "@sidereal/content/station-shops";
import type { DbConnection } from "@sidereal/net";
import type { ChartedField } from "@sidereal/sim/asteroid-fields";
import { prefabIdOfExterior } from "@sidereal/sim/ship-exterior";
import { sizeShare } from "@sidereal/sim/ship-fight";
import {
  stationOutlineDistance,
  largestBerthClass,
  worldToStation,
} from "@sidereal/sim/station-docking";
import {
  DELIVERY_SHIP_ID,
  isStationTraffic,
  stationTrafficMotion,
} from "./delivery-ships";
import { gateNear, gateState, inHyperspace, type GateState } from "./jump-gate";
import { isCarvedRock, rockContents } from "./mining";
import { courseTo, middleOf } from "./places";
import { pilesInSpace } from "./salvage";
import { bodyDisplayName } from "./shared-body-presentation";
import { contactPanel, contactVitals, targetIntel } from "./space-selection";
import { planOf } from "./station-near";
import { radioAction, radioContacts } from "./flight-calls";
import { factionName } from "./station-objects";

type Db = DbConnection["db"];
type Point = { x: number; y: number };
type Moving = Point & { vx: number; vy: number };
export type TargetBody = Moving & {
  id: string;
  key: string;
  name?: string;
  kind: string;
  appearance: string;
  star?: StarTraits;
  radius: number;
  heading: number;
};
/** Who looks: the ship at its helm, or the body in its suit. */
export interface Observer extends Moving {
  heading: number;
  shipId: string;
  systemId: string;
  pose: "helm" | "space" | "aboard";
}
/** What else stands on the chart of this star system. */
export interface SystemPlaces {
  bodies: readonly TargetBody[];
  fields: readonly ChartedField[];
}

export type TargetKind =
  | "ship"
  | "missile"
  | "body"
  | "gate"
  | "station"
  | "field"
  | "rock"
  | "salvage";
const PREFIX: readonly (readonly [string, TargetKind])[] = [
  ["space:ship:", "ship"],
  ["space:missile:", "missile"],
  ["space:body:", "body"],
  ["space:gate:", "gate"],
  ["space:station:", "station"],
  ["space:field:", "field"],
  ["asteroid:", "rock"],
  ["salvage:", "salvage"],
];
export function readTargetId(key: string | undefined) {
  const found = key && PREFIX.find(([prefix]) => key.startsWith(prefix));
  return found ? { kind: found[1], id: key.slice(found[0].length) } : undefined;
}

/** A station that a player owns. It is a vessel like a ship; only it stays, and everybody knows of it at
 * any distance. */
const veinOf = (db: Db, rockId: string) =>
  [...(db.nearbyFieldRockVeins?.iter() ?? [])].find(
    (vein) => vein.rockId === rockId,
  );
const ownedStation = (db: Db, id: string) =>
  db.visibleOwnStations?.shipId.find(id);

/** A field is where its rocks begin, seen from the ship. */
const nearestEdge = (field: ChartedField, from: Point): Point => {
  let best: Point = { x: field.at[0], y: field.at[1] },
    away = Infinity;
  for (const loop of field.loops)
    for (const [x, y] of loop) {
      const d = Math.hypot(x - from.x, y - from.y);
      if (d < away) {
        away = d;
        best = { x, y };
      }
    }
  return best;
};

/** Where it is now. Undefined: it is gone, or the server no longer shows it. */
export function targetAt(
  db: Db,
  key: string,
  { systemId, shipId, ...from }: Observer,
  places: SystemPlaces,
): (Moving & { radius: number }) | undefined {
  const target = readTargetId(key);
  if (!target) return;
  const { kind, id } = target,
    still = (at: Point, radius: number) => ({
      x: at.x,
      y: at.y,
      vx: 0,
      vy: 0,
      radius,
    });
  switch (kind) {
    case "ship": {
      if (id === shipId) return;
      const own = ownedStation(db, id);
      if (own) return own.systemId === systemId ? still(own, 18) : undefined;
      const row = isStationTraffic(id)
        ? stationTrafficMotion(db, id)
        : db.visibleShipMotion.shipId.find(id);
      return row && row.systemId === systemId
        ? { ...still(row, 12), vx: row.vx, vy: row.vy }
        : undefined;
    }
    case "missile": {
      const row = db.visibleMissiles.id.find(id);
      return row?.systemId === systemId
        ? { ...still(row, 1), vx: row.vx, vy: row.vy }
        : undefined;
    }
    case "body": {
      const row = places.bodies.find((body) => body.id === id);
      return row
        ? { ...still(row, row.radius), vx: row.vx, vy: row.vy }
        : undefined;
    }
    case "gate": {
      const row = db.visibleTransitGates.gateId.find(id),
        look = row?.systemId === systemId ? gateLook(row.look) : undefined;
      return row && look ? still(row, look.mouthM) : undefined;
    }
    case "station": {
      const row = db.visibleStations.stationId.find(id);
      return row?.systemId === systemId && !gateLookOfPlan(row.planId)
        ? still(middleOf(row), 60)
        : undefined;
    }
    case "field": {
      const field = places.fields.find((row) => row.id === id);
      return field && still(nearestEdge(field, from), 0);
    }
    case "rock": {
      const row = db.nearbyFieldAsteroids.id.find(id);
      return row?.systemId === systemId ? still(row, row.radius) : undefined;
    }
    case "salvage": {
      const row = pilesInSpace(db).find((pile) => pile.id === id);
      return row?.systemId === systemId ? still(row, 1) : undefined;
    }
  }
}

/** Radius of the frame about a gate or a station (m). */
export function placeSphere(
  db: Db,
  key: string,
): (Point & { radius: number }) | undefined {
  const target = readTargetId(key);
  if (target?.kind === "gate") {
    const row = db.visibleTransitGates.gateId.find(target.id),
      look = gateLook(row?.look);
    return row && look
      ? { x: row.x, y: row.y, radius: look.mouthM + 40 }
      : undefined;
  }
  const row =
    target?.kind === "station"
      ? db.visibleStations.stationId.find(target.id)
      : undefined;
  return row ? middleOf(row) : undefined;
}
/** The gate or station that stands at this point of space, with `slackM` about it. */
export function placeAtPoint(
  db: Db,
  systemId: string,
  { x, y }: Point,
  slackM: number,
): string | undefined {
  let best: string | undefined,
    away = slackM;
  for (const row of db.visibleStations.iter()) {
    const plan = row.systemId === systemId ? planOf(row) : undefined;
    if (!plan) continue;
    const m = stationOutlineDistance(plan, worldToStation(row, [x, y]));
    if (m > away) continue;
    away = m;
    // The solid halves of a gate belong to the gate.
    best = gateLookOfPlan(row.planId)
      ? undefined
      : "space:station:" + row.stationId;
  }
  if (best) return best;
  for (const row of db.visibleTransitGates.iter()) {
    const look = row.systemId === systemId ? gateLook(row.look) : undefined;
    if (look && Math.hypot(row.x - x, row.y - y) <= look.mouthM + 40 + slackM)
      return "space:gate:" + row.gateId;
  }
}

/** So many of the rocks about the ship are worth a press each. */
const ROCKS = 4,
  ROCK_RANGE_M = 1000;
/** A shot this long ago still says who fires at the ship (ms). */
const SHOT_AT_MS = 5000;
/** The ships in sight whose last shots went at this ship, or whose missiles fly at it. */
function shooters(db: Db, from: Observer, nowMs: number): string[] {
  const out: string[] = [];
  /** Does this way lead past the ship so near that it was meant? */
  const meant = (at: Point, dx: number, dy: number, reach: number) => {
    const x = from.x - at.x,
      y = from.y - at.y,
      along = Math.min(reach, x * dx + y * dy),
      off = Math.hypot(x - dx * along, y - dy * along);
    return along > 0 && off <= 40 + Math.hypot(x, y) * 0.05;
  };
  for (const shot of db.visibleShipMountTraces?.iter() ?? []) {
    const ago = Math.max(0, nowMs - Number(shot.activatedMicros) / 1000);
    if (shot.shipId === from.shipId || ago > SHOT_AT_MS) continue;
    const ship = db.visibleShipMotion.shipId.find(shot.shipId);
    if (ship?.systemId !== from.systemId) continue;
    // Both have flown on since it was fired.
    const s = ago / 1000,
      at = {
        x: ship.x - (ship.vx - from.vx) * s,
        y: ship.y - (ship.vy - from.vy) * s,
      },
      angle = ship.heading + shot.localHeading;
    if (meant(at, -Math.sin(angle), Math.cos(angle), shot.distanceM))
      out.push(ship.shipId);
  }
  if (db.ownIncomingMissiles?.shipId.find(from.shipId)?.count)
    for (const {
      shipId,
      systemId,
      x,
      y,
      vx,
      vy,
    } of db.visibleMissiles.iter()) {
      const speed = Math.hypot(vx, vy);
      if (
        shipId !== from.shipId &&
        systemId === from.systemId &&
        speed &&
        meant({ x, y }, vx / speed, vy / speed, Infinity)
      )
        out.push(shipId);
    }
  return out;
}
/** The ships that threaten the ship of the player or shoot at it now, whoever they fly for. */
export const attackers = (
  db: Db,
  from: Observer,
  nowMs = Date.now(),
): ReadonlySet<string> =>
  new Set(
    [
      ...[...db.ownPirateNotices.iter()]
        .filter(({ stage }) => stage === "warning" || stage === "attack")
        .map(({ shipId }) => shipId),
      ...shooters(db, from, nowMs),
    ].map((id) => "space:ship:" + id),
  );
/** Those the scanner marks as enemies. A beaten one is a wreck. */
const enemies = (db: Db, from: Observer) =>
  new Set(
    [...db.ownScannerContacts.iter()]
      .filter(
        ({ sourceId, shipId, hostile, atWar }) =>
          sourceId === from.shipId &&
          (hostile || atWar) &&
          db.ownPirateNotices.shipId.find(shipId)?.stage !== "beaten",
      )
      .map(({ shipId }) => "space:ship:" + shipId),
  );
/** All targets, the nearest first. Before them who attacks, then the other enemies, and under attack the
 * other ships too. */
export function listTargets(
  db: Db,
  from: Observer,
  places: SystemPlaces,
): string[] {
  const range = (key: string) => {
    const at = targetAt(db, key, from, places);
    return at ? Math.hypot(at.x - from.x, at.y - from.y) : Infinity;
  };
  const near = (ids: readonly string[]) =>
    ids
      .map((key) => ({ key, m: range(key) }))
      .filter(({ m }) => Number.isFinite(m))
      .sort((a, b) => a.m - b.m);
  const rocks = near(
    [...db.nearbyFieldAsteroids.iter()].map((row) => "asteroid:" + row.id),
  )
    .filter(({ m }) => m <= ROCK_RANGE_M)
    .slice(0, ROCKS);
  const attack = attackers(db, from),
    enemy = enemies(db, from),
    rank = (key: string) =>
      attack.has(key)
        ? 0
        : enemy.has(key)
          ? 1
          : attack.size && key.startsWith("space:ship:")
            ? 2
            : 3;
  return [
    ...near([
      ...new Set(
        [
          ...db.visibleShipMotion.iter(),
          ...(db.visibleOwnStations?.iter() ?? []),
        ].map((r) => "space:ship:" + r.shipId),
      ),
      ...[...db.visibleTransitGates.iter()].map(
        (r) => "space:gate:" + r.gateId,
      ),
      ...[...db.visibleStations.iter()].map(
        (r) => "space:station:" + r.stationId,
      ),
      ...places.bodies
        .filter(({ kind }) => kind !== "asteroid")
        .map((r) => "space:body:" + r.id),
      ...places.fields.map((r) => "space:field:" + r.id),
      ...pilesInSpace(db).map((r) => "salvage:" + r.id),
    ]),
    ...rocks,
  ]
    .sort((a, b) => rank(a.key) - rank(b.key) || a.m - b.m)
    .map(({ key }) => key);
}
/** A station or gate this far away still answers (m). */
const COMMS_RANGE_M = 25_000;
/** Who can be called from the helm: the nearest first. What can be asked is in the window of each. */
export function commsContacts(
  db: Db,
  from: Observer,
  docking: (DockingPanelState & { stationId: string }) | undefined,
): CommsContact[] {
  const found: (CommsContact & { m: number })[] = [];
  const offer = (at: Point, contact: Omit<CommsContact, "range">) => {
    const m = Math.hypot(at.x - from.x, at.y - from.y);
    if (m <= COMMS_RANGE_M) found.push({ ...contact, m, range: rangeLabel(m) });
  };
  for (const row of db.visibleStations.iter()) {
    if (row.systemId !== from.systemId || gateLookOfPlan(row.planId)) continue;
    const here = docking?.stationId === row.stationId ? docking : undefined,
      chip = here && dockingChip(here),
      free = here && !here.tooFar && !here.refusal ? here.free.length : 0;
    offer(middleOf(row), {
      id: "space:station:" + row.stationId,
      name: row.name,
      kind: stationKind(planOf(row)),
      icon: "station",
      state:
        chip ??
        (free
          ? {
              text: free === 1 ? "1 free berth" : `${free} free berths`,
              tone: "success",
            }
          : undefined),
    });
  }
  for (const row of db.visibleTransitGates.iter()) {
    if (row.systemId !== from.systemId || !gateLook(row.look)) continue;
    const gate = gateState(db, row.gateId);
    offer(row, {
      id: "space:gate:" + row.gateId,
      name: row.name,
      kind: gate ? `Jump gate to ${gate.leadsTo}` : "Jump gate",
      icon: "jump-gate",
      state: gate?.title
        ? { text: gate.title, tone: GATE_TONE[gate.tone] }
        : undefined,
    });
  }
  radioContacts(db, offer);
  return found.sort((a, b) => a.m - b.m).map(({ m: _, ...contact }) => contact);
}
/** The next one farther away, or the one before it, and round again at the end. From scrap, a rock or a
 * place the way leads to whoever attacks. */
export function stepTarget(
  targets: readonly string[],
  selected: string | undefined,
  step: 1 | -1,
  attacked = false,
): string | undefined {
  const { length } = targets;
  if (!length) return undefined;
  if (attacked && step > 0 && !selected?.startsWith("space:ship:"))
    return targets[0];
  const at = selected ? targets.indexOf(selected) : -1;
  if (at < 0) return targets[step > 0 ? 0 : length - 1];
  return targets[(at + step + length) % length];
}

// -------------------------------------------------------------- the facts

type Stat = ObjectDetailsState["stats"][number];
const stats = (rows: readonly (readonly [string, string | undefined])[]) =>
  rows.flatMap(([label, value]): Stat[] => (value ? [{ label, value }] : []));
const upper = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

const familyOf = new Map(
  NAMED_BODIES.map(({ id, name, kind, parentId }) => [
    id,
    { name, star: kind === "star", parentId },
  ]),
);
const AROUND_M = 5000;
function bodyFacts(
  db: Db,
  body: TargetBody,
  systemId: string,
): Pick<ObjectDetailsState, "name" | "category" | "stats" | "image" | "brief"> {
  const asset = celestialAsset(body.appearance),
    own = familyOf.get(body.id),
    parent = own?.parentId ? familyOf.get(own.parentId) : undefined,
    moon = body.kind === "moon" || (!!parent && !parent.star),
    star = body.kind === "star",
    harm = star && starRadiation(body.appearance, body.star),
    dead = star && starKind(body.appearance)?.sort !== "sun";
  // "Ocean Moon 2" is a picture; the kind is an ocean moon.
  const type = asset?.label.replace(/\s*\d+$/, "").toLowerCase();
  const orbits = [...familyOf.values()].filter(
    ({ parentId }) => parentId === body.id,
  );
  const stands = [
    ...[...db.visibleStations.iter()].filter(
      ({ planId }) => !gateLookOfPlan(planId),
    ),
    ...db.visibleTransitGates.iter(),
  ]
    .filter(
      (row) =>
        row.systemId === systemId &&
        Math.hypot(row.x - body.x, row.y - body.y) < AROUND_M,
    )
    .map(({ name }) => name);
  // Large among its own kind: not by how large the picture makes all of them.
  const radius = body.radius / drawnTimes(body),
    size = star
      ? undefined
      : moon
        ? radius < 6.5
          ? "Small"
          : "Large"
        : radius < 28
          ? "Small"
          : radius < 40
            ? "Medium"
            : "Large";
  return {
    name: bodyDisplayName(body),
    category:
      dead && asset ? asset.label : star ? "Star" : moon ? "Moon" : "Planet",
    image: asset && portraitUrl(asset.id),
    brief: {
      icon: star ? "sun" : moon ? "moon" : "planet",
      line: words(
        dead && asset
          ? asset.label
          : // "Temperate" alone says little; "Gas giant" and "Rocky moon" do.
            upper(type ?? body.kind) +
              (type && !star && !moon && !/giant|planet|world/.test(type)
                ? " planet"
                : ""),
        size,
        harm && "Radiation",
      ),
    },
    stats: stats([
      [
        "Class",
        dead || !type
          ? undefined
          : upper(moon || star ? type.replace(/ (moon|star)$/, "") : type),
      ],
      ["Size", size],
      ["Orbits", parent?.name],
      [
        star ? "Planets" : "Moons",
        star
          ? String(orbits.length || "")
          : orbits.map(({ name }) => name).join(", "),
      ],
      ["Close by", stands.join(", ")],
      [
        "Radiation",
        harm
          ? `${harm.perS * harm.intensity >= 80 ? "Strong" : harm.perS * harm.intensity >= 40 ? "Moderate" : "Weak"}, up to ${+(harm.reachM / 1000).toFixed(1)} km`
          : undefined,
      ],
    ]),
  };
}

const shipBerthsOf = (plan: ReturnType<typeof planOf>) =>
  plan?.berths.filter(({ kind }) => kind !== "eva").length ?? 0;
const stationKind = (plan: ReturnType<typeof planOf>) =>
  shipBerthsOf(plan) > 4 ? "Station" : "Outpost";
const depotAt = (
  { visibleTransitGates }: DbConnection["db"],
  systemId: string,
  at: Point,
  reachM: number,
) => {
  const depot = depotOf(systemId, (id) => visibleTransitGates.gateId.find(id));
  return !!depot && Math.hypot(depot.x - at.x, depot.y - at.y) <= reachM;
};

const shipType = (db: Db, shipId: string) => {
  const look = db.visibleShipDescriptions.shipId.find(shipId),
    prefab = look && prefabIdOfExterior(look.publishedExteriorAssetId);
  return prefab ? prefabById(prefab, look.appearanceRevision) : undefined;
};
/** Why the guns of the own ship do little to the hull of a larger one. Everybody sees that it is
 * larger: no scan is needed for this. */
function sizeText(db: Db, from: Observer, id: string) {
  const own = from.pose === "space" ? undefined : shipType(db, from.shipId),
    other = own && shipType(db, id),
    less = other ? 1 - sizeShare(own.sizeClass, other.sizeClass) : 0;
  return less
    ? `Larger than your ship: its hull takes ${Math.round(less * 100)} % less from your guns. Its shield takes all.`
    : undefined;
}

/** What stays the same while one looks at it: the numbers come from `targetReadings`. */
const words = (...parts: readonly (string | false | undefined)[]) =>
  parts.filter(Boolean).join(" · ");
export function targetDetails(
  c: DbConnection,
  key: string,
  from: Observer,
  places: SystemPlaces,
): ObjectDetailsState | undefined {
  const { db } = c,
    target = readTargetId(key),
    at = targetAt(db, key, from, places);
  if (!target || !at) return;
  const { kind, id } = target;
  const card = (
    card: Pick<ObjectDetailsState, "name" | "category" | "stats"> &
      Partial<ObjectDetailsState>,
  ): ObjectDetailsState => ({
    placementId: key,
    target: true,
    position: { x: at.x, y: at.y },
    actions: [],
    ...card,
  });
  switch (kind) {
    case "ship": {
      if (isStationTraffic(id))
        return card({
          name: id.startsWith(DELIVERY_SHIP_ID)
            ? "Delivery ship"
            : "Visitor shuttle",
          category: "Ship",
          brief: { icon: "ship", line: "Station traffic" },
          stats: [],
        });
      const look = db.visibleShipDescriptions.shipId.find(id),
        intel = targetIntel(c, key, from.shipId, from.systemId),
        found = db.ownScannerContacts.shipId.find(id),
        iff = found?.sourceId === from.shipId ? found : undefined,
        platform =
          iff?.platform ||
          look?.publishedExteriorAssetId === "prefab:fed.s.sentinel",
        type = shipType(db, id);
      const own = ownedStation(db, id);
      if (own)
        return card({
          name: own.name,
          category: "Player's station",
          brief: {
            icon: "station",
            line: own.mine ? "Your station" : `Station of ${own.ownerName}`,
          },
          stats: stats([
            ["Owner", own.mine ? "You" : own.ownerName],
            ["Docking", "Airlock collar"],
            [
              "Dock for me",
              own.welcome ? `Within ${LOCK_CALL_M / 1000} km` : "Pass required",
            ],
          ]),
          vitals: contactVitals(key, intel),
        });
      const category = platform ? "Defense station" : "Ship",
        tier = intel?.tier ?? 0,
        make = type && `${type.sizeClass} · ${type.name}`,
        side = tier >= 1 && iff?.faction;
      return card({
        ...contactPanel(key, intel, iff, make),
        name: look?.displayName || "Contact",
        category,
        brief: {
          icon: platform ? "station" : "ship",
          line: words(
            tier >= 2 && make ? make : category,
            side || "not identified",
          ),
        },
        about: db.visibleShipTows.shipId.find(id)
          ? "Waits for a tow home."
          : sizeText(db, from, id),
        vitals: contactVitals(key, intel),
      });
    }
    case "missile": {
      const row = db.visibleMissiles.id.find(id)!,
        intel = targetIntel(c, key, from.shipId, from.systemId);
      return card({
        ...contactPanel(key, intel, undefined, undefined, row.payload),
        name: "Missile",
        category: (intel?.tier ?? 0) >= 2 ? upper(row.variant) : "Ordnance",
        brief: {
          icon: "missile",
          line:
            (intel?.tier ?? 0) >= 2
              ? words(upper(row.variant), row.payload.toUpperCase())
              : "Not identified",
        },
      });
    }
    case "body": {
      const body = places.bodies.find((row) => row.id === id)!;
      return card(bodyFacts(db, body, from.systemId));
    }
    case "gate": {
      const row = db.visibleTransitGates.gateId.find(id)!,
        gate = gateState(db, id);
      return card({
        name: row.name,
        category: "Jump gate",
        brief: {
          icon: "jump-gate",
          line: words(
            gate?.fare !== undefined &&
              (gate.fare ? `${gate.fare} cr` : "Free"),
            gate?.leadsTo ? `To ${gate.leadsTo}` : "Jump gate",
          ),
        },
        stats: stats([
          ["Leads to", gate?.leadsTo],
          [
            "Price",
            gate?.fare === undefined
              ? undefined
              : gate.fare
                ? `${gate.fare} credits`
                : "Free",
          ],
          ["Owner", factionName(row.factionPaletteId)],
          [
            "Services",
            depotAt(db, from.systemId, row, 250)
              ? "Fuel and rounds"
              : undefined,
          ],
        ]),
      });
    }
    case "station": {
      const row = db.visibleStations.stationId.find(id)!,
        plan = planOf(row),
        berths = shipBerthsOf(plan),
        largest = plan && largestBerthClass(plan);
      const services = [
        // Said before one flies there: without it the last metres are flown by hand.
        plan &&
          (hasDockingControl(plan)
            ? "docking control"
            : berths > 0 && "docking by hand"),
        plan?.berths.some(({ kind }) => kind === "cargo") && "cargo bays",
        ...(plan ? stationTrades(plan.id) : []),
        depotAt(db, from.systemId, row, 1500) && "fuel and rounds",
      ].filter((text) => typeof text === "string");
      return card({
        name: row.name,
        category: stationKind(plan),
        brief: {
          icon: "station",
          line: words(stationKind(plan), factionName(row.factionId)),
        },
        stats: stats([
          ["Owner", factionName(row.factionId)],
          [
            "Berths",
            berths
              ? String(berths) + (largest ? " · up to " + largest : "")
              : undefined,
          ],
          ["Services", upper(services.join(", "))],
        ]),
      });
    }
    case "field": {
      const field = places.fields.find((row) => row.id === id)!;
      return card({
        name: field.name,
        category: "Asteroid field",
        brief: { icon: "asteroid", line: "Asteroid field" },
        noPicture: true,
        about: "Rocks to mine with a laser. Fly slowly in between them.",
        stats: [],
      });
    }
    case "rock": {
      const row = db.nearbyFieldAsteroids.id.find(id)!,
        shapes = [...(db.nearbyRockShapes?.iter() ?? [])],
        vein = veinOf(db, id),
        found = rockContents(row, vein, shapes),
        buyers =
          found && vein
            ? [...db.visibleStations.iter()].flatMap((station) =>
                materialBuyers(station.planId, vein.primaryMaterialId).map(
                  (shop) => `${nameText(station.name)}, ${nameText(shop.name)}`,
                ),
              )
            : [];
      return card({
        name: isCarvedRock(row, shapes) ? "Massive asteroid" : "Asteroid",
        category: "Asteroid",
        brief: {
          icon: "asteroid",
          line: words(
            `${Math.round(row.radius * 2)} m`,
            found || "Nothing to cut",
          ),
        },
        stats: stats([
          ["Diameter", `${Math.round(row.radius * 2)} m`],
          [
            "Lies",
            row.height
              ? `${Math.round(Math.abs(row.height) - row.radius)} m ${row.height < 0 ? "below" : "above"} you`
              : undefined,
          ],
          ["Found in it", found || "Nothing that a laser can cut"],
          ["Bought at", buyers.join(" · ")],
        ]),
      });
    }
    case "salvage": {
      const row = pilesInSpace(db).find((pile) => pile.id === id)!,
        [category, icon] =
          (
            {
              corpse: ["Lost crew", "suit"],
              loot_crate: ["Crate", "crate"],
              ore_chunk: ["Ore", "ore"],
            } as const
          )[row.kind as "corpse"] ?? (["Wreck", "hull"] as const);
      return card({
        name: row.sourceName,
        category,
        brief: { icon, line: category },
        stats: [],
      });
    }
  }
}

// ------------------------------------------------- what changes while one looks

const speed = (ms: number) =>
  ms < 9_950
    ? `${ms < 10 ? ms.toFixed(1) : Math.round(ms)} m/s`
    : `${(ms / 1000).toFixed(ms < 99_950 ? 1 : 0)} km/s`;
const compass = (x: number, y: number) =>
  `${((Math.round((Math.atan2(x, y) * 180) / Math.PI) % 360) + 360) % 360}°`;
export function targetReadings(
  c: DbConnection,
  key: string,
  from: Observer,
  places: SystemPlaces,
  approach?: DockingPanelState["approach"],
  /** The station that one is inside of: nothing is far away there. */
  inside?: string,
): TargetReading[] {
  if (inHyperspace(c.db, from.shipId)) return [];
  if (approach) {
    const readings = approachReadings(approach);
    // The reticle measures the gate itself. The pilot stops at the entry point.
    if (key.startsWith("space:gate:") && readings[0])
      readings[0].value += " to entry";
    return readings;
  }
  if (inside && key === "space:station:" + inside) return [];
  const at = targetAt(c.db, key, from, places);
  if (!at) return [];
  const x = at.x - from.x,
    y = at.y - from.y,
    // The speed of a ship is telemetry: only a strong scanner reads it.
    read =
      !/^space:(ship|missile):/.test(key) ||
      (targetIntel(c, key, from.shipId, from.systemId)?.tier ?? 0) >= 3;
  return [
    { label: "Distance", value: rangeLabel(Math.hypot(x, y)) },
    {
      label: "Relative speed",
      value: read ? speed(Math.hypot(at.vx - from.vx, at.vy - from.vy)) : "—",
    },
    { label: "Bearing", value: compass(x, y) },
  ];
}

/** Metres from the middle of something at which the ship stops beside it. */
const STOP_M: Partial<Record<TargetKind, number>> = {
  ship: 250,
  body: 60,
  rock: 50,
  salvage: 40,
};
const HERE_M = 60;
/** The place a ship flies to for this target; undefined when it is there. */
export function targetCourse(
  db: Db,
  key: string,
  from: Observer,
  places: SystemPlaces,
): Point | undefined {
  const target = readTargetId(key),
    at = targetAt(db, key, from, places);
  if (!target || !at) return;
  if (target.kind === "ship" && isStationTraffic(target.id)) return;
  if (target.kind === "gate" || target.kind === "station")
    return courseTo(
      {
        stations: db.visibleStations.iter(),
        gates: db.visibleTransitGates.iter(),
      },
      target.id,
      from,
    );
  const away = Math.hypot(at.x - from.x, at.y - from.y),
    stop = (STOP_M[target.kind] ?? 0) + at.radius;
  if (away <= stop + HERE_M) return;
  const share = 1 - stop / away;
  return {
    x: from.x + (at.x - from.x) * share,
    y: from.y + (at.y - from.y) * share,
  };
}

export interface TargetInput {
  from: Observer;
  places: SystemPlaces;
  /** The autopilot can take the ship somewhere. */
  canFly: boolean;
  /** The clamps of a berth have the ship. */
  held?: boolean;
  /** Where it flies by itself now. */
  flying?: Point;
  /** That flight is a docking by itself. */
  docksItself?: boolean;
  /** What the tooltip of this thing offers: the beam, the drones, the laser. */
  offers: readonly ActionTipRow[];
  /** The docking of the station that is selected, if the ship can ask it. */
  docking?: DockingPanelState;
  request: { pending: boolean; error: string };
}
const GATE_TONE = {
  ready: "success",
  wait: "warning",
  stop: "danger",
} as const;
export const FLY = "fly",
  STOP_FLIGHT = "stop-flight",
  GATE_OPEN = "gate-open",
  GATE_STOP = "gate-stop",
  DOCK_LOCK = "dock-lock",
  UNDOCK_LOCK = "undock-lock",
  STATION_GUESTS = "station-guests";
/** The collar link that holds this ship at a station that a player owns. */
export const linkAtLock = (
  db: Pick<Db, "ownShipDockingLinks" | "visibleOwnStations">,
  shipId: string | undefined,
) => {
  for (const link of shipId ? (db.ownShipDockingLinks?.iter() ?? []) : []) {
    if (link.state !== "docked") continue;
    const stationId =
      link.shipAId === shipId
        ? link.shipBId
        : link.shipBId === shipId
          ? link.shipAId
          : undefined;
    if (stationId && db.visibleOwnStations?.shipId.find(stationId))
      return { link, stationId };
  }
  return undefined;
};
/** So near, a station of a player takes a ship to its lock (the server has the same number). */
const LOCK_CALL_M = 3_000;

// A second pilot can ask before the busy state has reached their screen.
function gateError(error: string) {
  if (error.startsWith("gate_busy:"))
    return "Gate in use. Try again when it is ready.";
  if (
    error.startsWith("gate_cooling_down:") ||
    error.startsWith("gate_recovering:")
  )
    return "The gate is cooling down. Try again shortly.";
  if (error.startsWith("gate_faulted:") || error.startsWith("power_offline:"))
    return "The gate is out of order.";
  return error;
}

function gateRows(gate: GateState, gateName?: string): ActionTipRow[] {
  const { command } = gate;
  if (command?.id === "stop")
    return [{ id: GATE_STOP, label: command.text, allowed: true }];
  if (!command && gate.tone === "ready") return [];
  const open: ActionTipRow =
    command?.id === "open"
      ? {
          id: GATE_OPEN,
          label: "Open",
          ...(gateName && { object: gateName }),
          spoken: "Open the gate",
          allowed: true,
        }
      : {
          id: GATE_OPEN,
          label: "Open",
          ...(gateName && { object: gateName }),
          spoken: "Open the gate",
          allowed: false,
          // The line above says what to do.
          why: command ? "Too far away" : "Not yet",
        };
  return [open];
}

/** Its state, its actions and what is missing for them. Read each frame while it is selected. */
export function targetView(
  c: DbConnection,
  key: string,
  input: TargetInput,
): TargetView | undefined {
  const target = readTargetId(key);
  if (!target) return;
  if (target.kind === "ship" && isStationTraffic(target.id))
    return { id: key, rows: [] };
  const { from, places, offers, docking, request } = input,
    { db } = c,
    helm = from.pose === "helm",
    rows: ActionTipRow[] = [...offers];
  let chip: TargetView["chip"],
    note: string | undefined,
    // It opens for the ship, or the ship is inside.
    jumping = false;
  if (target.kind === "gate" && helm) {
    const gate = gateState(db, target.id);
    if (gate) {
      if (gate.title) chip = { text: gate.title, tone: GATE_TONE[gate.tone] };
      note = gate.text || undefined;
      jumping = !gate.command && gate.tone === "ready";
      rows.push(
        ...gateRows(gate, db.visibleTransitGates.gateId.find(target.id)?.name),
      );
    }
  }
  const own = target.kind === "ship" ? ownedStation(db, target.id) : undefined,
    lock = helm ? linkAtLock(db, from.shipId) : undefined,
    held = input.held || !!lock;
  if (own) {
    chip = own.mine
      ? { text: "Yours", tone: "success" }
      : own.welcome
        ? { text: "You may enter", tone: "success" }
        : { text: "No pass", tone: "warning" };
    if (!own.welcome)
      note = `It belongs to ${own.ownerName}. Ask them for a pass to dock.`;
    const m = Math.hypot(own.x - from.x, own.y - from.y),
      { flying } = input;
    if (lock?.stationId === target.id) {
      rows.push({ id: UNDOCK_LOCK, label: "Undock", allowed: true });
      if (own.welcome)
        note = "Leave the helm and walk through the docked airlock.";
    } else if (
      own.mine &&
      db.ownShipBuildQueue?.shipId.find(target.id)?.currentLabel ===
        CORE_UNFOLDING
    ) {
      note = "Wait for the core to unfold, then choose Dock for me.";
    } else if (
      helm &&
      input.docksItself &&
      flying &&
      Math.hypot(own.x - flying.x, own.y - flying.y) < 400
    )
      rows.push({ id: STOP_FLIGHT, label: "Stop docking", allowed: true });
    else if (helm && own.welcome && !held && m <= LOCK_CALL_M)
      rows.push({
        ...{ id: DOCK_LOCK, label: "Dock for me", allowed: input.canFly },
        why: input.canFly ? undefined : "The autopilot is not ready",
      });
    if (own.mine)
      rows.push({ id: STATION_GUESTS, label: "Who may enter", allowed: true });
  } else if (target.kind === "ship") {
    const heard = helm && db.ownFlightCalls?.shipId.find(target.id),
      at = heard && db.visibleShipMotion.shipId.find(target.id);
    if (at && heard)
      note = radioAction(heard, rows, Math.hypot(at.x - from.x, at.y - from.y));
    const row = db.ownScannerContacts.shipId.find(target.id),
      iff = row?.sourceId === from.shipId ? row : undefined;
    if (iff)
      chip = iff.atWar
        ? { text: "At war", tone: "danger" }
        : iff.hostile
          ? { text: "Hostile", tone: "danger" }
          : { text: "Neutral", tone: "success" };
  }
  if (target.kind === "rock" && helm && !offers.length) {
    const rock = db.nearbyFieldAsteroids.id.find(target.id);
    // An empty rock says so itself. No laser would help there.
    if (
      rock &&
      rockContents(rock, veinOf(db, target.id), [
        ...(db.nearbyRockShapes?.iter() ?? []),
      ])
    )
      note = "This ship has no mining laser for it.";
  }
  if (target.kind === "salvage" && !offers.length)
    note = helm
      ? "A salvage projector or a salvage drone brings it aboard. Or go out to it."
      : "Come closer: the beam of the suit pulls it in.";
  const busy = docking?.phase && !/^(hold|assigned)$/.test(docking.phase);
  if (
    helm &&
    !busy &&
    !jumping &&
    !rows.some(({ id }) => id === GATE_STOP || id === STOP_FLIGHT)
  ) {
    const goal = targetCourse(db, key, from, places);
    const there =
      !!goal &&
      !!input.flying &&
      Math.hypot(goal.x - input.flying.x, goal.y - input.flying.y) <
        Math.max(400, Math.hypot(goal.x - from.x, goal.y - from.y) * 0.05);
    const label = "Fly there",
      spoken = target.kind === "gate" ? "Fly to the gate" : "Fly there";
    if (there)
      rows.push({
        id: STOP_FLIGHT,
        label: "Stop the autopilot",
        allowed: true,
      });
    // Docking control has the ship on the last metres: no second way there.
    else if (goal && !(docking?.phase === "assigned"))
      rows.push(
        input.canFly && !held
          ? { id: FLY, label, spoken, allowed: true }
          : {
              id: FLY,
              label,
              spoken,
              allowed: false,
              why: held ? "Undock first" : "The autopilot is not ready",
            },
      );
  }
  // The docking control has the key while it offers something. Flying there has the key of the
  // autopilot: whoever wants to stand up in open space must not fly off instead.
  const flight = (id: string) => id === FLY || id === STOP_FLIGHT;
  const first =
    docking && dockingKey(docking)
      ? -1
      : rows.findIndex(({ id, allowed }) => allowed && !flight(id));
  return {
    id: key,
    chip,
    note,
    error:
      (target.kind === "gate" ? gateError(request.error) : request.error) ||
      undefined,
    docking,
    rows: rows.map((row, i) => ({
      ...row,
      // While flying, P cancels the current course even if another target is selected.
      key:
        i === first
          ? "E"
          : row.allowed &&
              (row.id === STOP_FLIGHT || (row.id === FLY && !input.flying))
            ? "P"
            : undefined,
    })),
  };
}

/** Show a nearby gate. Only the selected gate knows whether entry is possible. */
const HINT_M = 1500;
/** One line at the helm while a place is near, or has a berth for this ship, and something else or
 * nothing is selected. */
export function targetNear(
  db: Db,
  selected: string | undefined,
  docking: (DockingPanelState & { stationId: string }) | undefined,
): TargetHint | undefined {
  const station = docking && "space:station:" + docking.stationId;
  if (docking?.phase && station !== selected) {
    const way = docking.approach?.text,
      name = berthName({ id: docking.berthId, kind: docking.kind });
    return docking.phase === "docked"
      ? { id: station!, name: docking.station, text: "Docked" }
      : { id: station!, name, text: way ?? "Your berth", lasting: !!way };
  }
  // The nearer one of the two.
  const near = gateNear(db),
    gate = near && "space:gate:" + near.gate.gateId,
    free = !!docking && !docking.tooFar && !docking.refusal;
  if (gate && near.rangeM < HINT_M && !(free && docking.rangeM < near.rangeM))
    return gate === selected
      ? undefined
      : { id: gate, name: near.gate.name, text: "Gate nearby" };
  return free && station !== selected
    ? { id: station!, name: docking.station, text: "Close enough to dock" }
    : undefined;
}
