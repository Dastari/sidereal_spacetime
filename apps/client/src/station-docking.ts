/**
 * The station docks as this client may see them (issue #490): lane lights and collars for the scene, and
 * the pilot's docking panel. Everything comes from accepted rows and the station plan; nothing here decides.
 */
import { playerWords } from "./error-note";
import { enterOnFreshPower } from "./pilot-power";
import { shipPlan } from "./grid-storage";
import { brokenEquipment } from "./station-ways";
import { landsOnPads } from "@sidereal/content/landing-pads";
import { gameAudio } from "./game-audio";
import { middleOf } from "./places";
import type { DbConnection } from "@sidereal/net";
import type { ChatNote, ContextNotice } from "@sidereal/canvas-ui";
import type { DockingPanelState } from "@sidereal/canvas-ui/docking-panel";
import type {
  StationCargoRow,
  LandedShip,
  PadNow,
  StationDockingState,
} from "@sidereal/render/station-docking";
import { hostedStation } from "@sidereal/sim/station-structure";
import {
  berthName,
  hasDockingControl,
  type StationPlan,
} from "@sidereal/content/station-plan";
import {
  berthPassages,
  type BerthedShip,
  type BerthPassages,
} from "@sidereal/sim/station-berth-floor";
import {
  inOwnHangar,
  padMotion,
  padStairs,
  padStand,
  padTravelM,
} from "@sidereal/sim/station-pad";
import {
  STATION_DOCKING,
  berthHoldsShip,
  collarExtension,
  berthOffers,
  berthRefusal,
  largestBerthClass,
  berthState,
  fitBerth,
  motionInStation,
  shipBerths,
  shipDockProfile,
  withWorkingDoors,
  stationOutlineDistance,
  stationToWorld,
  worldToStation,
  type BerthTraffic,
  type ShipDockProfile,
} from "@sidereal/sim/station-docking";
import { ATTACKER_BERTH_TEXT } from "@sidereal/sim/station-defence";
import {
  approachAdvice,
  holdRings,
  laneGates,
  berthRoute,
  gateFor,
  type LaneViewer,
  wayAhead,
} from "@sidereal/sim/station-lanes";
import {
  CARGO_WAIT_TEXT,
  STATION_CARGO,
  cargoBayAt,
  type CargoWait,
} from "@sidereal/sim/station-cargo";
import { activeCharacter } from "./character-roster";
import { prefabIdOfExterior } from "@sidereal/sim/ship-exterior";
import {
  logicDoorStates,
  modelsOfDocument,
  publishedExteriorModels,
  type PrefabModels,
} from "./eva";
import { deliveriesAtDock } from "./delivery-ships";
import { around, planOf } from "./station-near";
import {
  hangarPanelHeight,
  type HangarPanelState,
} from "@sidereal/canvas-ui/hangar-panel";
import { createOperationId } from "./operation-id";

/** The panel shows within this distance of a station (m). */
const PANEL_RANGE_M = 2500;
type Db = DbConnection["db"];
type Host = NonNullable<ReturnType<Db["visibleStations"]["stationId"]["find"]>>;

/** The outside of a ship: its own document when one is aboard, else its published exterior. */
export function shipModels(db: Db, shipId: string): PrefabModels | null {
  for (const { id, documentJson } of db.ownConstructionInstances?.iter() ??
    []) {
    const own = id === shipId ? modelsOfDocument(documentJson) : null;
    // A guest gets the document without its wiring, so without a door that works.
    if (own?.logic?.doors.some(({ exterior }) => exterior)) return own;
  }
  const row = db.visibleShipDescriptions.shipId.find(shipId);
  return row
    ? publishedExteriorModels(
        row.publishedExteriorAssetId,
        row.appearanceRevision,
      )
    : null;
}
const profiles = new WeakMap<PrefabModels, ShipDockProfile>();
/** Its hull and the airlocks that can open. Null: this page does not know the ship, only the server does. */
function profileOf(db: Db, shipId: string): ShipDockProfile | null {
  const models = shipModels(db, shipId);
  if (!models) return null;
  let profile = profiles.get(models);
  if (!profile) {
    const doors = new Set(models.logic?.doors.map(({ doorId }) => doorId));
    profile = withWorkingDoors(
      shipDockProfile(models.eva, models.sizeClass),
      (id) => doors.has(id),
    );
    profiles.set(models, profile);
  }
  return profile;
}
export const shipSizeClass = (db: Db, shipId: string) =>
  profileOf(db, shipId)?.shipClass;
/** Half of the ship's length and width (m). */
export function shipHalfSize(db: Db, shipId: string) {
  const hull = profileOf(db, shipId)?.hull;
  if (!hull?.length) return;
  const half = (i: 0 | 1) => Math.max(...hull.map((at) => Math.abs(at[i])));
  return { length: half(1), width: half(0) };
}
function traffic(db: Db, stationId: string, ownShipId: string): BerthTraffic {
  const taken = new Set<string>(),
    closed = new Set<string>();
  for (const row of db.visibleStationBerths.iter()) {
    if (row.stationId !== stationId) continue;
    if (row.state === "closed") closed.add(row.berthId);
    else if (row.shipId !== ownShipId || !ownShipId) taken.add(row.berthId);
  }
  return { taken, closed };
}

/** The server's clock (s), read from the newest time in what it sent: at most a message behind. */
const clock = { offset: -Infinity };
export function serverSeconds(times: Iterable<bigint>) {
  const here = performance.now() / 1000;
  for (const micros of times)
    clock.offset = Math.max(clock.offset, Number(micros) / 1e6 - here);
  return here + clock.offset;
}
/** Known `serverTimeMs - performance.now()` offset, or undefined before any positive server timestamp arrives. */
export function serverClockOffsetMs(): number | undefined {
  return Number.isFinite(clock.offset) && clock.offset > 0
    ? clock.offset * 1000
    : undefined;
}
/** Server-corrected wall time in ms (`Date.now()` fallback only before the first server timestamp). */
export function serverNowMs(now = performance.now(), wallMs = Date.now()) {
  const offset = serverClockOffsetMs();
  return offset !== undefined ? now + offset : wallMs;
}
/** Converts a server microsecond timestamp into local monotonic `performance.now()` ms. */
export function serverMicrosToLocalMs(
  micros: bigint,
  now = performance.now(),
  wallMs = Date.now(),
) {
  const offset = serverClockOffsetMs();
  return offset !== undefined
    ? Number(micros) / 1000 - offset
    : now + (Number(micros) / 1000 - wallMs);
}
/** Crates that a station's beam holds: they are not in the hold, though their place is kept. */
export function cratesInBeams(db: Db): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const row of db.visibleStationCargo.iter())
    if (row.place === "beam") ids.add(row.containerId);
  return ids;
}
function cargoOf(
  db: Db,
  stationId: string,
  delivered: readonly StationCargoRow[],
) {
  const rows = [...db.visibleStationCargo.iter()].filter(
    (row) => row.stationId === stationId,
  );
  if (!rows.length && !delivered.length) return;
  return {
    rows: [
      ...rows.map((row) => ({
        ...row,
        markSeconds: Number(row.markMicros) / 1e6,
      })),
      ...delivered,
    ],
    // Delivered crates bring their own time; without other crates there is no clock to read.
    serverSeconds: rows.length
      ? serverSeconds(rows.map(({ markMicros }) => markMicros))
      : 0,
  };
}

/** A ship's shape, for its doors and its hull. */
function modelOf(db: Db, shipId: string) {
  const row = db.visibleShipDescriptions.shipId.find(shipId);
  return (
    row &&
    publishedExteriorModels(
      row.publishedExteriorAssetId,
      row.appearanceRevision,
    )?.eva
  );
}
/** The ships down in their hangars that the player may know of: the one they are in, aboard or on foot
 * beside the ship. No row of the station names them (`visible_station_berths`), only the player's own. */
function hangarsBelow(
  db: Db,
  near: NonNullable<ReturnType<typeof around>>,
  /** Also from the lock or the passage before it: the scene draws it while that room is seen. */
  passing = false,
) {
  const { claim, visit, plan, shipId, actor, host } = near,
    pads = new Map(
      plan.berths
        .filter(({ kind }) => kind === "pad")
        .map(({ id, hangar }) => [id, hangar]),
    );
  if (!visit)
    return claim &&
      !floats(db, actor.id) &&
      pads.has(claim.berthId) &&
      inOwnHangar("pad", claim.phase) &&
      actor.shipId === shipId
      ? [claim]
      : [];
  return hangarRows(db, host.stationId).filter(
    (row) =>
      row.shipId === visit.hangarId ||
      (passing &&
        !visit.hangarId &&
        row.enters &&
        visit.deck ===
          plan.rooms.find(({ id }) => id === pads.get(row.berthId))?.deck),
  );
}
const hangarRows = (db: Db, stationId: string) =>
  [...db.ownHangars.iter()].filter(
    (row) => row.stationId === stationId && inOwnHangar("pad", row.phase),
  );
/** Outside in a suit. They still count as aboard the ship they came from, wherever that one stands. */
const floats = (db: Db, characterId: string) =>
  [...(db.ownEvaBody?.iter() ?? [])].some(
    (body) => body.characterId === characterId,
  );
/** The kind of the berth that a claim names. */
function berthKind(db: Db, claim: { stationId: string; berthId: string }) {
  const host = db.visibleStations.stationId.find(claim.stationId);
  return host
    ? planOf(host)?.berths.find(({ id }) => id === claim.berthId)?.kind
    : undefined;
}
/** The ship stands in its own hangar, where there is nothing of space to see. Read from its berth:
 * `own_hangars` has rows only for who walks on the station, not for the pilot aboard. */
export function inHangar(db: Db, shipId: string) {
  const claim = db.ownStationBerth.shipId.find(shipId);
  return !!claim && inOwnHangar(berthKind(db, claim) ?? "", claim.phase);
}
/** The station that the player is inside of: on a walk there, or aboard in their own hangar. */
export const insideStation = (db: Db, shipId: string) =>
  [...db.ownStationVisit.iter()][0]?.stationId ??
  (inHangar(db, shipId) && ![...(db.ownEvaBody?.iter() ?? [])].length
    ? db.ownStationBerth.shipId.find(shipId)?.stationId
    : undefined);
/** The lock under this pad opens to the player. */
export const opensHangar = (db: Db, stationId: string) => (padId: string) =>
  hangarRows(db, stationId).some(({ berthId }) => berthId === padId);

/** What there is to choose at the lock where the player stands: whose hangar, and who may come along. */
export function hangarPanelAt(
  db: Db,
  stationId: string,
  /** The pad over the hangar behind this lock. */
  padId: string,
  /** The others at the lock. */
  people: readonly { id: string; name: string }[],
): HangarPanelState | undefined {
  const here = hangarRows(db, stationId).filter((r) => r.berthId === padId),
    own = here.find((row) => row.enters && row.mine),
    guests = own?.guests.map(({ characterId: id, name }) => ({ id, name }));
  const state: HangarPanelState = {
    hangars: [...here]
      .sort((a, b) => (a.shipId < b.shipId ? -1 : 1))
      .map(({ shipId, shipName, ownerName, mine, enters }) => ({
        ...{ shipId, shipName, enters },
        ...(!mine && { ownerName }),
      })),
    ...(own && {
      own: {
        shipId: own.shipId,
        guests: guests!,
        waiting: people.filter(({ id }) => !guests!.some((g) => g.id === id)),
      },
    }),
  };
  return hangarPanelHeight(state) ? state : undefined;
}
/** The landing pads of the station and the ships on them. */
function landings(
  db: Db,
  near: NonNullable<ReturnType<typeof around>>,
): { pads: PadNow[]; landed: LandedShip[] } | undefined {
  const { host, plan, claim, visit, shipId, actor } = near,
    kinds = new Map(plan.berths.map(({ id, kind }) => [id, kind]));
  if (![...kinds.values()].includes("pad")) return undefined;
  const below = hangarsBelow(db, near, true),
    rows = [...db.visibleStationBerths.iter()].filter(
      (row) =>
        row.stationId === host.stationId &&
        row.state !== "closed" &&
        kinds.get(row.berthId) === "pad" &&
        !below.some(({ berthId }) => berthId === row.berthId),
    ),
    now = serverSeconds([
      ...rows.map(({ phaseMicros }) => phaseMicros),
      ...(claim ? [claim.phaseMicros] : []),
      ...below.map(({ phaseMicros }) => phaseMicros),
    ]),
    pads: PadNow[] = [],
    landed: LandedShip[] = [];
  for (const row of [
    ...rows.map(({ berthId, state, shipId, phaseMicros }) => ({
      berthId,
      state,
      shipId,
      phaseMicros,
    })),
    ...below.map(({ berthId, phase, shipId, phaseMicros }) => ({
      ...{ berthId, state: phase, shipId, phaseMicros },
    })),
  ]) {
    const seconds = now - Number(row.phaseMicros) / 1e6,
      own =
        below.find((hangar) => hangar.shipId === row.shipId) ??
        (row.shipId === shipId ? claim : undefined),
      motion = padMotion(row.state, seconds, own?.moveSeconds),
      aboard =
        !!own && !visit && actor.shipId === row.shipId && !floats(db, actor.id),
      model = (row.shipId && modelOf(db, row.shipId)) || undefined,
      stand = padStand(model);
    pads.push({
      topM: stand.topM,
      berthId: row.berthId,
      motion,
      below:
        inOwnHangar("pad", row.state) ||
        (aboard && motion.down === 1 && motion.hatch === 0),
    });
    if (!row.shipId || !berthHoldsShip(row.state)) continue;
    const stairs = own ? collarExtension(row.state, seconds) : 0,
      door =
        own && stairs === 1 && visit
          ? model?.entries.find(({ id }) => id === own.entryId)
          : undefined;
    landed.push({
      shipId: row.shipId,
      berthId: row.berthId,
      dropM: motion.down * padTravelM(plan, row.berthId, stand),
      struts: motion.struts,
      stairs,
      entryId: own?.entryId ?? "",
      aboard,
      stairM:
        own && door
          ? padStairs(
              { x: own.toX, y: own.toY, heading: own.toHeading },
              door,
              stand,
            ).heightM
          : undefined,
    });
  }
  return { pads, landed };
}

type Near = NonNullable<ReturnType<typeof around>>;
/** The berth of the last visit, for the gate by which docking control still flies the ship out. */
let last: { shipId: string; stationId: string; berthId: string } | undefined;
const fitBerthCache = new WeakMap<
  StationPlan,
  WeakMap<ShipDockProfile, Map<string, ReturnType<typeof fitBerth>>>
>();
function cachedFitBerth(
  plan: StationPlan,
  berthId: string,
  profile: ShipDockProfile,
) {
  let byProfile = fitBerthCache.get(plan);
  if (!byProfile) {
    byProfile = new WeakMap();
    fitBerthCache.set(plan, byProfile);
  }
  let byBerth = byProfile.get(profile);
  if (!byBerth) {
    byBerth = new Map();
    byProfile.set(profile, byBerth);
  }
  let res = byBerth.get(berthId);
  if (!res) {
    res = fitBerth(plan, berthId, profile);
    byBerth.set(berthId, res);
  }
  return res;
}

const gateForCache = new WeakMap<
  StationPlan,
  WeakMap<ShipDockProfile, Map<string, ReturnType<typeof gateFor>>>
>();
function cachedGateFor(
  plan: StationPlan,
  berthId: string,
  profile: ShipDockProfile,
) {
  let byProfile = gateForCache.get(plan);
  if (!byProfile) {
    byProfile = new WeakMap();
    gateForCache.set(plan, byProfile);
  }
  let byBerth = byProfile.get(profile);
  if (!byBerth) {
    byBerth = new Map();
    byProfile.set(profile, byBerth);
  }
  if (byBerth.has(berthId)) return byBerth.get(berthId);
  const res = gateFor(plan, berthId, profile);
  byBerth.set(berthId, res);
  return res;
}

const planBerthKinds = new WeakMap<StationPlan, Map<string, string>>();
function berthKindOf(plan: StationPlan, berthId: string) {
  let map = planBerthKinds.get(plan);
  if (!map) {
    map = new Map();
    for (const b of plan.berths) map.set(b.id, b.kind);
    planBerthKinds.set(plan, map);
  }
  return map.get(berthId);
}

/** What the ship is doing here, and whether it fits through the gate of its lane. */
function viewerOf(
  db: Db,
  { plan, claim, shipId, host: { stationId } }: Near,
): LaneViewer | undefined {
  if (claim) last = { shipId, stationId, berthId: claim.berthId };
  const out =
      !claim &&
      last?.shipId === shipId &&
      last.stationId === stationId &&
      fliesIn(db, shipId) === "out",
    visit = claim ?? (out ? { phase: "departing", ...last! } : undefined);
  if (!visit) return;
  const { phase, berthId } = visit,
    profile = berthId ? profileOf(db, shipId) : undefined;
  return {
    phase,
    berthId,
    wide: !!profile && !cachedGateFor(plan, berthId, profile),
  };
}

/** The stairs of the ship in whose hangar they stand. */
function stairsHere(db: Db) {
  const visit = [...db.ownStationVisit.iter()][0];
  if (!visit?.hangarId) return;
  const row = hangarRows(db, visit.stationId).find(
      ({ shipId }) => shipId === visit.hangarId,
    ),
    model = row && modelOf(db, row.shipId),
    door = model?.entries.find(({ id }) => id === row?.entryId);
  if (!row || !model || !door) return;
  return {
    shipId: row.shipId,
    ...padStairs(
      { x: row.toX, y: row.toY, heading: row.toHeading },
      door,
      padStand(model),
    ),
  };
}
/** Somebody on the stairs of a ship in its own hangar: where the stairs reach the floor. */
export function hangarStairsFoot(db: Db, at: { x: number; y: number }) {
  const stairs = stairsHere(db);
  return stairs?.heightM([at.x, at.y]) ? stairs.foot : undefined;
}
/** Somebody in the hangar of this ship: where one goes up to it. */
export function hangarWayUp(db: Db, shipId: string) {
  const stairs = stairsHere(db);
  return stairs?.shipId === shipId ? stairs.foot : undefined;
}

/** For the scene. `inside` is true while the player looks at a deck instead of space. */
export function stationDockingScene(
  db: Db,
  inside: boolean,
): StationDockingState | undefined {
  const near = around(db, true);
  if (!near) return;
  const { host, plan, shipId, visit } = near;
  const taken = new Set<string>(),
    closed = new Set<string>();
  const berthRows: (ReturnType<
    Db["visibleStationBerths"]["iter"]
  > extends Iterable<infer T>
    ? T
    : never)[] = [];
  const ships: {
    berthId: string;
    phase: string;
    collarM: number;
    shiftM: number;
  }[] = [];
  const revParts: (string | boolean | undefined)[] = [];
  for (const row of db.visibleStationBerths.iter()) {
    revParts.push(row.key + row.state + row.revision);
    if (row.stationId !== host.stationId) continue;
    berthRows.push(row);
    if (row.state === "closed") closed.add(row.berthId);
    else if (row.shipId !== shipId || !shipId) taken.add(row.berthId);
    if (
      row.state !== "closed" &&
      row.state !== "assigned" &&
      row.state !== "returning"
    ) {
      ships.push({
        berthId: row.berthId,
        phase: row.state,
        collarM: row.collarM,
        shiftM: row.shiftM,
      });
    }
  }
  const deliveries = deliveriesAtDock(db, host.stationId);
  const status: BerthTraffic = { taken, closed };
  const within = inside || !!visit,
    hatches = hatchesOf(db, host.stationId),
    viewer = viewerOf(db, near),
    broken = brokenEquipment(db, host.stationId);
  let gunsPowered = true;
  for (const row of db.ownStationWarnings.iter()) {
    if (row.stationId === host.stationId && !row.armed) {
      gunsPowered = false;
      break;
    }
  }
  for (let i = 0; i < deliveries.ships.length; i++)
    ships.push(deliveries.ships[i]!);
  return {
    brokenEquipment: broken,
    revision: [
      host.stationId,
      within,
      ...(broken ?? []),
      viewer?.phase,
      viewer?.berthId,
      viewer?.wide,
      ...revParts,
      ...hatches.map((row) => row.berthId + row.phase + row.revision),
      ...deliveries.ships.map(({ berthId, phase }) => berthId + phase),
    ].join("|"),
    stationId: host.stationId,
    plan,
    factionId: host.paint ?? host.factionId,
    // Only who is marked by the station hears of its guns.
    gunsPowered,
    pose: { x: host.x, y: host.y, heading: host.heading },
    traffic: status,
    viewer,
    ships,
    hatches: hatches.map(({ berthId, phase }) => ({ berthId, phase })),
    cargo: cargoOf(db, host.stationId, deliveries.cargo),
    inside: within,
    ...landings(db, near),
    berths: visit
      ? berthsForWalker(
          db,
          host,
          plan,
          hangarsBelow(db, near)[0],
          berthRows,
          hatches,
        )
      : undefined,
  };
}

const hatchesOf = (db: Db, stationId: string) => {
  const out: (ReturnType<Db["visibleStationHatches"]["iter"]> extends Iterable<
    infer T
  >
    ? T
    : never)[] = [];
  for (const row of db.visibleStationHatches.iter())
    if (row.stationId === stationId) out.push(row);
  return out;
};

let walked: { key: string; berths: BerthPassages } | undefined;
/** Collars and the ship in their hangar for the player's own steps, by the rule the server walks by. */
function berthsForWalker(
  db: Db,
  host: Host,
  plan: StationPlan,
  /** The ship in whose hangar they walk. */
  below: ReturnType<typeof hangarsBelow>[number] | undefined,
  stationBerths?: readonly (ReturnType<
    Db["visibleStationBerths"]["iter"]
  > extends Iterable<infer T>
    ? T
    : never)[],
  stationHatches?: ReturnType<typeof hatchesOf>,
) {
  const candidates: {
    key: string;
    revision: number | bigint;
    shipId: string;
    berthId: string;
    state: string;
    collarM: number;
    shiftM: number;
    kind: string;
  }[] = [];
  const heldShipIds = new Set<string>();
  const berthSource = stationBerths ?? db.visibleStationBerths.iter();
  for (const row of berthSource) {
    if (row.stationId !== host.stationId || !berthHoldsShip(row.state))
      continue;
    const kind = berthKindOf(plan, row.berthId);
    if (!kind || kind === "cargo") continue;
    if (kind === "pad" && row.shipId !== below?.shipId) continue;
    candidates.push({
      key: row.key,
      revision: row.revision,
      shipId: row.shipId,
      berthId: row.berthId,
      state: row.state,
      collarM: row.collarM,
      shiftM: row.shiftM,
      kind,
    });
    heldShipIds.add(row.shipId);
  }
  if (
    below &&
    below.stationId === host.stationId &&
    berthHoldsShip(below.phase)
  ) {
    const kind = berthKindOf(plan, below.berthId);
    if (kind && kind !== "cargo") {
      candidates.push({
        key: `below/${below.shipId}`,
        revision: below.revision,
        shipId: below.shipId,
        berthId: below.berthId,
        state: below.phase,
        collarM: below.collarM,
        shiftM: below.shiftM,
        kind,
      });
      heldShipIds.add(below.shipId);
    }
  }
  let logicByShip:
    | Map<
        string,
        (ReturnType<Db["visibleShipLogic"]["iter"]> extends Iterable<infer T>
          ? T
          : never)[]
      >
    | undefined;
  if (heldShipIds.size > 0) {
    logicByShip = new Map();
    for (const r of db.visibleShipLogic.iter()) {
      if (!heldShipIds.has(r.shipId)) continue;
      let list = logicByShip.get(r.shipId);
      if (!list) {
        list = [];
        logicByShip.set(r.shipId, list);
      }
      list.push(r);
    }
  }
  const held: BerthedShip[] = [],
    keys: string[] = [host.stationId, String(host.revision)];
  for (let i = 0; i < candidates.length; i++) {
    const row = candidates[i]!;
    const motion = db.visibleShipMotion.shipId.find(row.shipId),
      profile = profileOf(db, row.shipId),
      models = shipModels(db, row.shipId);
    if (!motion || !models?.logic || !profile) continue;
    const { doors } = logicDoorStates(
      logicByShip?.get(row.shipId) ?? [],
      row.shipId,
      models.logic,
      true,
    );
    const openEntries = new Set<string>();
    for (const [id, isOpen] of doors) if (isOpen) openEntries.add(id);
    // The collar's door, as the server chose it for this berth.
    const fit = cachedFitBerth(plan, row.berthId, profile);
    const entryId = fit.ok ? fit.fit.entryId : "";
    // Out long enough for people, or the ship's door would still be shut.
    const open = row.state === "docked" && openEntries.has(entryId);
    keys.push(row.key, String(row.revision), String(open), ...openEntries);
    held.push({
      shipId: row.shipId,
      berthId: row.berthId,
      kind: row.kind === "pad" ? "pad" : "collar",
      collarM: row.collarM,
      shiftM: row.shiftM,
      pose: motionInStation(host, motion),
      model: models.eva,
      entryId,
      openEntries,
      open,
    });
  }
  const airlocks = new Set<string>();
  const hatches = stationHatches ?? hatchesOf(db, host.stationId);
  for (let i = 0; i < hatches.length; i++) {
    const h = hatches[i]!;
    if (h.phase === "open") airlocks.add(h.berthId);
  }
  const key = [...keys, "/", ...[...airlocks].sort()].join("|");
  if (walked?.key !== key)
    walked = { key, berths: berthPassages(plan, held, airlocks) };
  return walked.berths;
}

let offers:
  | {
      key: string;
      profile: ShipDockProfile;
      free: DockingPanelState["free"];
      any: boolean;
    }
  | undefined;
/** Every berth to walk ashore from that nobody has, whatever its size. */
const openBerths = (plan: StationPlan, status: BerthTraffic) =>
  shipBerths(plan).flatMap(({ id, kind }) =>
    kind !== "cargo" && berthState(plan, id, status) === "free"
      ? [{ id, kind, place: "" }]
      : [],
  );
function freeBerths(
  plan: StationPlan,
  profile: ShipDockProfile,
  status: BerthTraffic,
  key: string,
) {
  const full = [key, ...status.taken, "/", ...status.closed].join("|");
  if (offers?.key === full && offers.profile === profile) return offers;
  const all = berthOffers(plan, profile, status);
  const canChoose = all.some(({ state }) => state === "free");
  const rooms = new Map(plan.rooms.map((room) => [room.id, room]));
  const berths = new Map(shipBerths(plan).map((berth) => [berth.id, berth]));
  const name = (id: string) => {
    const berth = berths.get(id)!,
      room = rooms.get(berth.room);
    return berth.kind === "pad" ? "Landing pads" : (room?.name ?? "");
  };
  offers = {
    key: full,
    profile,
    any: all.some(({ state, kind }) => state !== "unfit" && kind !== "cargo"),
    free: all
      // Keep the cargo door explanation, but never let it replace the queue.
      .filter(
        ({ state, kind, berthId }) =>
          state === "free" ||
          (canChoose &&
            kind === "cargo" &&
            !profile.cargoDoors?.length &&
            berthState(plan, berthId, status) === "free"),
      )
      .map(({ berthId, kind, state }) => ({
        ...{ id: berthId, kind, place: name(berthId) },
        ...(state === "unfit" && { unfit: true }),
      })),
  };
  return offers;
}

/** Somebody walks a station while their ship is not at a berth there: they came in through an airlock, or
 * the ship was moved. */
export function shipIsAway(db: Db): boolean {
  const actor = activeCharacter(db);
  return (
    !!actor &&
    [...db.ownStationVisit.iter()].some(
      (row) =>
        row.characterId === actor.id &&
        row.stationId === actor.shipId &&
        !!row.returnShipId,
    ) &&
    !atStationBerth(db)
  );
}
export const SHIP_AWAY_NOTICE = {
  title: "Your ship is not at a berth here",
  short: "A shuttle goes there from every departures board",
  lines: ["A shuttle takes you to it. It leaves from every departures board."],
  // News on the way in, not a state to look at: the line of the job leads there.
  ...{ icon: "ship", seconds: 10 },
} satisfies ContextNotice;
/** The ship is held where people walk across, so no other way over is offered. */
export function atStationBerth(db: Db): boolean {
  const near = around(db),
    claim = near?.claim;
  return (
    !!claim &&
    berthHoldsShip(claim.phase) &&
    near.plan.berths.find(({ id }) => id === claim.berthId)?.kind !== "cargo"
  );
}

/** A freighter can have holds on both sides. Only the assigned door faces the quay. */
export function cargoGridAdvice(db: Db, shipId: string) {
  const entry = db.ownStationBerth.shipId.find(shipId)?.entryId;
  const door = profileOf(db, shipId)?.cargoDoors?.find((d) => d.id === entry);
  if (!door) return "Use the grid by the cargo door.";
  // Ship-local X is starboard, Y is forward.
  const [x, y] = door.normal;
  const side =
    Math.abs(x) > Math.abs(y)
      ? x < 0
        ? "port"
        : "starboard"
      : y < 0
        ? "aft"
        : "forward";
  return `Use the grid by the ${side} cargo door.`;
}

/** The pilot's crates at the cargo bay that holds the ship. */
function cargoAtBay(db: Db, shipId: string, stationId: string, bayId: string) {
  const own = [...db.ownStationCargo.iter()].filter(
      (row) => row.stationId === stationId && row.bayId === bayId,
    ),
    released = new Set(own.map(({ containerId }) => containerId)),
    count = (test: (row: (typeof own)[number]) => boolean) =>
      own.filter(test).length;
  const plan = shipPlan(db, shipId);
  const decks = new Map(
    [...(db.ownConstructionDecks?.iter() ?? [])].map((d) => [d.id, d]),
  );
  const waiting = own.filter((row) => row.released && row.place !== "beam"),
    // The reason of the one that is next: "busy" only says that others come first.
    note = (
      waiting.find((row) => row.note && row.note !== "busy") ?? waiting[0]
    )?.note as CargoWait | undefined;
  return {
    aboard: [...db.ownShipCargoContainers.iter()].filter(
      (row) =>
        row.shipId === shipId &&
        !released.has(row.id) &&
        (!plan || plan.onGrid(decks.get(row.deckId), row)),
    ).length,
    waiting: waiting.length,
    flying: count((row) => row.place === "beam" || row.place === "stowing"),
    stored: count(
      (row) => !row.released && !/ship|beam|stowing/.test(row.place),
    ),
    wait: (note && CARGO_WAIT_TEXT[note]) || undefined,
  };
}

/** The order "Dock for me" or "Undock for me" that the ship flies now. */
function fliesIn(db: Db, shipId: string): DockingPanelState["flies"] {
  for (const row of db.ownShipAutopilot.iter())
    if (row.shipId === shipId && row.active)
      return row.stage === "Docking"
        ? "in"
        : row.stage === "Undocking"
          ? "out"
          : row.stage === "Waiting"
            ? "waits"
            : undefined;
}

/** Why the ship waits, and which other berths it could have now (#1682). */
function waiting(
  plan: StationPlan,
  profile: ShipDockProfile | undefined,
  status: BerthTraffic,
  wanted: string,
  key: string,
) {
  // Somebody who waits for any berth gets the first one that is free.
  if (!wanted) return { free: [], text: undefined };
  const berths = shipBerths(plan),
    asked = berthName(berths.find(({ id }) => id === wanted) ?? { id: wanted }),
    free = profile
      ? freeBerths(plan, profile, status, key).free.filter(
          ({ id, unfit }) => id !== wanted && !unfit,
        )
      : [],
    why = {
      taken: `${asked} is taken.`,
      closed: `${asked} is closed.`,
      free: `Something is in the way of ${asked}.`,
    }[berthState(plan, wanted, status)];
  return {
    free,
    text: `${why} ${free.length ? "Wait here, or choose another one." : "Wait at the hold ring."}`,
  };
}

/** For the HUD, while the player is in the pilot seat near a station. */
export function dockingPanel(
  db: Db,
  pilot: boolean,
  request: { pending: boolean; error: string } = { pending: false, error: "" },
  /** Its computer and its engines could follow the docking control of a station. */
  follows = false,
): (DockingPanelState & { stationId: string }) | undefined {
  if (!pilot) return;
  const near = around(db);
  if (!near?.motion || near.visit) return;
  const { host, plan, claim, motion, rangeM, shipId } = near;
  if (rangeM > PANEL_RANGE_M && !claim) return;
  const profile = profileOf(db, shipId),
    middle = middleOf(host);
  const status = traffic(db, host.stationId, shipId);
  const flies = fliesIn(db, shipId),
    offersKey = `${host.stationId}@${shipId}`;
  const background = db.ownBackground?.iter().next().value;
  const largest = !claim && largestBerthClass(plan);
  const base = {
    stationId: host.stationId,
    station:
      host.name +
      (background?.returnStationId === host.stationId ? " · Home" : "") +
      (largest ? ` (up to ${largest})` : ""),
    rangeM: Math.hypot(motion.x - middle.x, motion.y - middle.y),
    pending: request.pending,
    watchCheck: plan.id === "keystone" && background?.watchCheck,
    error: request.error || undefined,
    free: [] as DockingPanelState["free"],
    berthId: claim?.berthId ?? "",
    kind: claim ? berthKind(db, claim) : undefined,
    queue: claim?.queue ?? 0,
  };
  if (claim) {
    const result = profile && fitBerth(plan, claim.berthId, profile),
      ship = motionInStation(host, motion);
    const bay =
      claim.phase === "docked" ? cargoBayAt(plan, claim.berthId) : undefined;
    if (claim.phase === "hold") {
      const { free, text } = waiting(
          plan,
          profile ?? undefined,
          status,
          claim.wantedBerthId,
          offersKey,
        ),
        approach = approachAdvice(plan, claim, undefined, ship);
      return {
        ...base,
        phase: claim.phase,
        free,
        approach: { ...approach, text: text ?? approach.text },
      };
    }
    return {
      ...base,
      cargo: bay && cargoAtBay(db, shipId, host.stationId, bay.id),
      phase: claim.phase,
      control: follows && hasDockingControl(plan),
      flies,
      approach:
        /releasing|departing/.test(claim.phase) && flies
          ? undefined
          : flies
            ? // It does not follow the lanes, so the pilot reads the way to the berth itself.
              {
                text: "",
                distanceM: result?.ok
                  ? Math.hypot(
                      ship.x - result.fit.pose.x,
                      ship.y - result.fit.pose.y,
                    )
                  : 0,
                speedMs: Math.hypot(ship.vx, ship.vy),
                offsetM: 0,
              }
            : {
                ...approachAdvice(
                  plan,
                  viewerOf(db, near)!,
                  result?.ok ? result.fit : undefined,
                  ship,
                ),
                ...(bay && {
                  text: `${claim.berthId} · ${cargoGridAdvice(db, shipId)}`,
                }),
              },
    };
  }
  // The berth is free again before the ship is clear of the others.
  if (flies && flies !== "in") return { ...base, phase: "departing", flies };
  const berths = profile && freeBerths(plan, profile, status, offersKey);
  return {
    ...base,
    phase: "",
    tooFar: rangeM > STATION_DOCKING.requestRangeM,
    refusal: db.ownStationWarnings.stationId.find(host.stationId)
      ? `${ATTACKER_BERTH_TEXT}.`
      : profile && !profile.airlocks.length
        ? "This ship has no airlock that can open to a station."
        : berths && !berths.any
          ? `${berthRefusal(plan, profile)}.`
          : undefined,
    collarsOnly:
      !!profile &&
      !landsOnPads(profile.shipClass) &&
      plan.berths.some(({ kind }) => kind === "pad"),
    // Nothing here says that it cannot dock, so the pilot may ask, and the station answers.
    unsure: !profile,
    free: berths?.free ?? openBerths(plan, status),
  };
}

/** The outer hatches of a ship at a berth that open into the station's air, by the server's rule
 * (`openToStationAir`): the one at the collar, and on a pad all of them. At the lock of a station that
 * a player owns that is so for the ship and for the station. */
export function hatchesIntoStation(
  db: Db,
  shipId: string,
): ((hatchId: string) => boolean) | undefined {
  const locks = [...(db.ownShipDockingLinks?.iter() ?? [])].flatMap((link) =>
    link.state === "docked" && db.visibleOwnStations.shipId.find(link.shipAId)
      ? link.shipAId === shipId
        ? [link.entryAId]
        : link.shipBId === shipId
          ? [link.entryBId]
          : []
      : [],
  );
  if (locks.length) return (hatchId) => locks.includes(hatchId);
  const claim = db.ownStationBerth.shipId.find(shipId);
  if (claim?.phase !== "docked" && claim?.phase !== "releasing") return;
  const kind = berthKind(db, claim);
  if (kind === "cargo") return;
  return (hatchId) => kind === "pad" || hatchId === claim.entryId;
}

/** Where the berth that the ship has asked for leads: a point in space to steer to, or, when the
 * ship is docked, the door to leave it by (in the frame of the ship). */
export function berthLead(
  db: Db,
  pilot?: { follows: boolean; dock: () => void },
):
  | {
      planId: string;
      landing?: ContextNotice;
      space?: { x: number; y: number; lines: readonly string[] };
      exit?: { x: number; y: number };
    }
  | undefined {
  const near = around(db);
  if (!near?.claim || !near.motion || near.visit) return;
  const { host, plan, claim, motion, shipId } = near,
    planId = plan.id,
    profile = profileOf(db, shipId),
    result = profile && fitBerth(plan, claim.berthId, profile),
    fit = result?.ok ? result.fit : undefined;
  if (claim.phase === "docked") {
    const door = profile?.airlocks.find(({ id }) => id === fit?.entryId);
    return { planId, exit: door && { x: door.hatch[0], y: door.hatch[1] } };
  }
  let landing: ContextNotice | undefined;
  const mark = (at: readonly [number, number], label: string) => {
    const [x, y] = stationToWorld(host, at);
    return {
      planId,
      ...(landing && { landing }),
      space: { x, y, lines: [label] },
    };
  };
  const route = berthRoute(plan, claim.berthId);
  if (claim.phase === "hold") {
    const ring = holdRings(plan, route?.lane)[0];
    return ring ? mark(ring.at, "Wait here") : { planId };
  }
  if (claim.phase !== "assigned" || !fit) return { planId };

  // The hand-flown lane guide moves with the ship. Only the final point is the berth.
  if (!fliesIn(db, shipId)) {
    const ship = motionInStation(host, motion);
    const { step, text } = approachAdvice(plan, viewerOf(db, near)!, fit, ship);
    if (pilot && fit.kind === "pad") {
      landing = landingNotice(
        claim.berthId,
        Math.hypot(ship.x - fit.pose.x, ship.y - fit.pose.y),
        text,
        pilot.follows && hasDockingControl(plan) ? pilot.dock : undefined,
      );
    }
    if (step === "gate") {
      const gate = laneGates(plan).find(
        ({ laneId }) => laneId === route?.lane.id,
      );
      if (gate) return mark(gate.at, `Gate ${gate.letter}`);
    }
    const at = wayAhead(plan, fit, ship);
    if (at[0] !== fit.pose.x || at[1] !== fit.pose.y)
      return mark(at, "Steer here");
  }
  return mark(
    [fit.pose.x, fit.pose.y],
    berthName({ id: claim.berthId, kind: berthKind(db, claim) }),
  );
}

/** Use the same step as the docking panel. Keep the changing instructions
 * in the message column, leaving the view of the pad clear. */
export function landingNotice(
  berthId: string,
  metres: number,
  step: string,
  dock?: () => void,
): ContextNotice | undefined {
  if (metres > 60) return;
  return {
    title: `Pad ${berthId}`,
    short: step,
    lines: [step],
    icon: "helm",
    rank: 2,
    folds: true,
    ...(dock && {
      action: {
        id: `land:${berthId}`,
        label: "Dock for me",
        note: "Let docking control fly the ship in.",
        run: dock,
      },
    }),
  };
}

/** Range hints stay on the controls. They aren't replies from the station. */
export function dockingReply(error: unknown) {
  const body = playerWords(String(error));
  if (!/too far away|fly closer/i.test(body)) return body;
}

/** Sends the pilot's wishes, one at a time, and keeps the server's answer for the panel. */
export function createDockingCommands(
  connection: () => DbConnection | null | undefined,
  changed: () => void,
  record?: (note: ChatNote) => void,
) {
  const request = { pending: false, error: "" };
  let clear: ReturnType<typeof setTimeout> | undefined;
  async function send(run: (c: DbConnection) => Promise<unknown>) {
    const c = connection();
    if (!c?.isActive || request.pending) return;
    clearTimeout(clear);
    Object.assign(request, { pending: true, error: "" });
    changed();
    try {
      await run(c);
    } catch (error) {
      request.error = error instanceof Error ? error.message : String(error);
      clear = setTimeout(() => {
        request.error = "";
        changed();
      }, 6000);
    }
    request.pending = false;
    changed();
  }
  const samePoweredShip = (
    c: DbConnection,
    actorId: string | undefined,
    shipId: string | undefined,
  ) => {
    if (!actorId || !shipId || c !== connection() || !c.isActive) return false;
    const current = activeCharacter(c.db);
    if (!current || current.id !== actorId || current.shipId !== shipId)
      return false;
    return !!c.db.ownShipPower.shipId.find(shipId)?.corePowered;
  };
  return {
    request,
    send: (run: (c: DbConnection) => Promise<unknown>) => void send(run),
    requestBerth: (berthId: string) =>
      void send(async (c) => {
        const near = around(c.db);
        if (near) {
          gameAudio.prepare("console");
          const { stationId, name } = near.host;
          const berth = near.plan.berths.find((b) => b.id === berthId);
          const target = berth ? " at " + berthName(berth) : "";
          record?.({
            name: "You",
            body: `${name}, requesting docking${target}.`,
          });
          const operationId = createOperationId();
          try {
            await enterOnFreshPower(
              () =>
                c.reducers.requestStationBerth({
                  stationId,
                  berthId,
                  operationId,
                }),
              () => samePoweredShip(c, near.actor.id, near.shipId),
            );
          } catch (error) {
            const body = dockingReply(error);
            if (
              body &&
              c === connection() &&
              activeCharacter(c.db)?.id === near.actor.id
            )
              record?.({ name, body });
            throw error;
          }
        }
      }),
    cancelBerth: () =>
      void send((c) =>
        c.reducers.cancelStationBerth({ operationId: createOperationId() }),
      ),
    leaveBerth: () =>
      void send((c) => {
        const actor = activeCharacter(c.db);
        const shipId = actor?.shipId;
        const operationId = createOperationId();
        return enterOnFreshPower(
          () => c.reducers.leaveStationBerth({ operationId }),
          () => samePoweredShip(c, actor?.id, shipId),
        );
      }),
    moveCargo: (load: boolean) =>
      void send(async (c) => {
        const near = around(c.db),
          bay = near?.claim && cargoBayAt(near.plan, near.claim.berthId);
        if (!near || !bay) return;
        const { stationId } = near.host,
          own = [...c.db.ownStationCargo.iter()],
          released = new Set(own.map(({ containerId }) => containerId));
        const ids = load
          ? own
              .filter(
                (row) =>
                  row.stationId === stationId &&
                  row.bayId === bay.id &&
                  !row.released &&
                  row.place !== "beam",
              )
              .map(({ containerId }) => containerId)
          : [...c.db.ownShipCargoContainers.iter()]
              .filter(
                (row) => row.shipId === near.shipId && !released.has(row.id),
              )
              .map(({ id }) => id);
        await c.reducers.releaseStationCargo({
          stationId,
          bayId: bay.id,
          shipId: near.shipId,
          containerIds: ids.slice(0, STATION_CARGO.releaseLimit),
          load,
          operationId: createOperationId(),
        });
      }),
    stopCargo: () =>
      void send((c) =>
        c.reducers.withdrawStationCargo({
          containerIds: [...c.db.ownStationCargo.iter()]
            .filter((row) => row.released)
            .map(({ containerId }) => containerId)
            .slice(0, STATION_CARGO.releaseLimit),
          operationId: createOperationId(),
        }),
      ),
    dispose: () => clearTimeout(clear),
  };
}
