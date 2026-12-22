/**
 * The station docks as this client may see them (issue #490): lane lights and collars for the scene, and
 * the pilot's docking panel. Everything comes from accepted rows and the station plan; nothing here decides.
 */
import type { DbConnection } from "@sidereal/net";
import type { DockingPanelState } from "@sidereal/canvas-ui/docking-panel";
import type { StationDockingState } from "@sidereal/render/station-docking";
import { hostedStation } from "@sidereal/sim/station-structure";
import type { StationPlan } from "@sidereal/content/station-plan";
import { prefabById } from "@sidereal/content/prefabs";
import {
  berthPassages,
  type BerthedShip,
  type BerthPassages,
} from "@sidereal/sim/station-berth-floor";
import {
  STATION_DOCKING,
  berthHoldsShip,
  berthOffers,
  fitBerth,
  motionInStation,
  shipBerths,
  shipDockProfile,
  withWorkingDoors,
  stationOutlineDistance,
  worldToStation,
  type BerthTraffic,
  type ShipDockProfile,
} from "@sidereal/sim/station-docking";
import { approachAdvice } from "@sidereal/sim/station-lanes";
import { activeCharacter } from "./character-roster";
import { prefabIdOfExterior } from "@sidereal/sim/ship-exterior";
import { logicDoorStates, publishedExteriorModels } from "./eva";
import { createOperationId } from "./operation-id";

/** The panel shows within this distance of a station (m). */
const PANEL_RANGE_M = 2500;
type Db = DbConnection["db"];
type Host = NonNullable<ReturnType<Db["visibleStations"]["stationId"]["find"]>>;

const planOf = (host: Host) => hostedStation(host)?.plan;

const profiles = new Map<string, ShipDockProfile | null>();
/** A ship's hull and the airlocks that can open, from its published exterior. */
function profileOf(db: Db, shipId: string): ShipDockProfile | null {
  const row = db.visibleShipDescriptions.shipId.find(shipId);
  if (!row) return null;
  const key = `${row.publishedExteriorAssetId}@${row.appearanceRevision}`;
  let profile = profiles.get(key);
  if (profile === undefined) {
    const models = publishedExteriorModels(
        row.publishedExteriorAssetId,
        row.appearanceRevision,
      ),
      id = prefabIdOfExterior(row.publishedExteriorAssetId),
      doc = id ? prefabById(id, row.appearanceRevision) : undefined;
    profile = null;
    if (models && doc) {
      const doors = new Set(models.logic?.doors.map(({ doorId }) => doorId));
      profile = withWorkingDoors(
        shipDockProfile(models.eva, doc.sizeClass),
        (id) => doors.has(id),
      );
    }
    profiles.set(key, profile);
  }
  return profile;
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

/** The ship the player is on, or came from, with the station that matters to it. */
function around(db: Db) {
  const actor = activeCharacter(db);
  if (!actor?.connected) return;
  const visit = [...db.ownStationVisit.iter()].find(
    (row) => row.characterId === actor.id,
  );
  const shipId = visit?.returnShipId ?? actor.shipId;
  const claim = db.ownStationBerth.shipId.find(shipId);
  const motion = db.visibleShipMotion.shipId.find(shipId);
  let host: Host | undefined,
    rangeM = Infinity;
  const wanted = visit?.stationId ?? claim?.stationId;
  for (const row of db.visibleStations.iter()) {
    const plan = planOf(row);
    if (!plan || (wanted && row.stationId !== wanted)) continue;
    const distance = motion
      ? stationOutlineDistance(plan, worldToStation(row, [motion.x, motion.y]))
      : 0;
    if (distance >= rangeM) continue;
    host = row;
    rangeM = distance;
  }
  const plan = host && planOf(host);
  return host && plan
    ? { actor, visit, shipId, claim, motion, host, plan, rangeM }
    : undefined;
}

/** For the scene. `inside` is true while the player looks at a deck instead of space. */
export function stationDockingScene(
  db: Db,
  inside: boolean,
): StationDockingState | undefined {
  const near = around(db);
  if (!near) return;
  const { host, plan, claim, shipId, visit } = near;
  const ships = [...db.visibleStationBerths.iter()].filter(
    (row) =>
      row.stationId === host.stationId &&
      row.state !== "closed" &&
      row.state !== "assigned",
  );
  const status = traffic(db, host.stationId, shipId);
  const within = inside || !!visit;
  return {
    revision: [
      host.stationId,
      within,
      claim?.phase,
      claim?.berthId,
      ...[...db.visibleStationBerths.iter()].map(
        (row) => row.key + row.state + row.revision,
      ),
    ].join("|"),
    plan,
    pose: { x: host.x, y: host.y, heading: host.heading },
    traffic: status,
    viewer: claim ? { phase: claim.phase, berthId: claim.berthId } : undefined,
    ships: ships.map(({ berthId, state, collarM, shiftM }) => ({
      berthId,
      phase: state,
      collarM,
      shiftM,
    })),
    inside: within,
    berths: visit ? berthsForWalker(db, host, plan) : undefined,
  };
}

let walked: { key: string; berths: BerthPassages } | undefined;
/** Collars and ships in the bays for the player's own steps, by the rule the server walks by. */
function berthsForWalker(db: Db, host: Host, plan: StationPlan) {
  const held: BerthedShip[] = [],
    keys: string[] = [host.stationId, String(host.revision)];
  for (const row of db.visibleStationBerths.iter()) {
    if (row.stationId !== host.stationId || !berthHoldsShip(row.state))
      continue;
    const motion = db.visibleShipMotion.shipId.find(row.shipId),
      description = db.visibleShipDescriptions.shipId.find(row.shipId),
      profile = profileOf(db, row.shipId),
      models =
        description &&
        publishedExteriorModels(
          description.publishedExteriorAssetId,
          description.appearanceRevision,
        );
    if (!motion || !models?.logic || !profile) continue;
    const { doors } = logicDoorStates(
      [...db.visibleShipLogic.iter()].filter((r) => r.shipId === row.shipId),
      row.shipId,
      models.logic,
      true,
    );
    const openEntries = new Set(
      [...doors].filter(([, open]) => open).map(([id]) => id),
    );
    const kind = plan.berths.find(({ id }) => id === row.berthId)?.kind;
    if (!kind || kind === "cargo") continue;
    const bay = kind === "bay";
    // The collar's door, as the server chose it for this berth.
    const fit = fitBerth(plan, row.berthId, profile);
    const entryId = fit.ok ? fit.fit.entryId : "";
    // Out long enough for people, or the ship's door would still be shut.
    const open =
      row.state === "docked" && (bay ? true : openEntries.has(entryId));
    keys.push(row.key, String(row.revision), String(open), ...openEntries);
    held.push({
      shipId: row.shipId,
      berthId: row.berthId,
      kind: bay ? "bay" : "collar",
      collarM: row.collarM,
      shiftM: row.shiftM,
      pose: motionInStation(host, motion),
      model: models.eva,
      entryId,
      openEntries,
      open,
    });
  }
  const key = keys.join("|");
  if (walked?.key !== key) walked = { key, berths: berthPassages(plan, held) };
  return walked.berths;
}

let offers:
  | { key: string; free: { id: string; place: string }[]; any: boolean }
  | undefined;
function freeBerths(
  plan: StationPlan,
  profile: ShipDockProfile,
  status: BerthTraffic,
  key: string,
) {
  const full = [key, ...status.taken, "/", ...status.closed].join("|");
  if (offers?.key === full) return offers;
  const all = berthOffers(plan, profile, status);
  const rooms = new Map(plan.rooms.map((room) => [room.id, room]));
  const berths = new Map(shipBerths(plan).map((berth) => [berth.id, berth]));
  const name = (id: string) => {
    const berth = berths.get(id)!,
      room = rooms.get(berth.room);
    if (berth.kind !== "bay") return room?.name ?? "";
    // Hangars have a room each: name the district they are in.
    return plan.districts.find((d) => d.id === room?.district)?.name ?? "";
  };
  offers = {
    key: full,
    any: all.some(({ state }) => state !== "unfit"),
    free: all
      .filter(({ state }) => state === "free")
      .map(({ berthId }) => ({ id: berthId, place: name(berthId) })),
  };
  return offers;
}

/** The ship is held at a berth: people walk across, so no other way over is offered. */
export function atStationBerth(db: Db): boolean {
  const phase = around(db)?.claim?.phase;
  return !!phase && berthHoldsShip(phase);
}

/** For the HUD, while the player is in the pilot seat near a station. */
export function dockingPanel(
  db: Db,
  pilot: boolean,
  request: { pending: boolean; error: string },
): DockingPanelState | undefined {
  if (!pilot) return;
  const near = around(db);
  if (!near?.motion || near.visit) return;
  const { host, plan, claim, motion, rangeM, shipId } = near;
  if (rangeM > PANEL_RANGE_M && !claim) return;
  const profile = profileOf(db, shipId);
  const status = traffic(db, host.stationId, shipId);
  const base = {
    station: host.name,
    rangeM,
    pending: request.pending,
    error: request.error || undefined,
    free: [] as DockingPanelState["free"],
    berthId: claim?.berthId ?? "",
    queue: claim?.queue ?? 0,
  };
  if (claim) {
    const result = profile && fitBerth(plan, claim.berthId, profile);
    return {
      ...base,
      phase: claim.phase,
      approach: approachAdvice(
        plan,
        claim,
        result?.ok ? result.fit : undefined,
        motionInStation(host, motion),
      ),
    };
  }
  const berths =
    profile && freeBerths(plan, profile, status, `${host.stationId}@${shipId}`);
  return {
    ...base,
    phase: "",
    tooFar: rangeM > STATION_DOCKING.requestRangeM,
    refusal: !profile?.airlocks.length
      ? "This ship has no airlock that can open to a station."
      : !berths?.any
        ? "No berth here is the right size for your ship."
        : undefined,
    free: berths?.free ?? [],
  };
}

/** Sends the pilot's wishes, one at a time, and keeps the server's answer for the panel. */
export function createDockingCommands(
  connection: () => DbConnection | null | undefined,
  changed: () => void,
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
  return {
    request,
    requestBerth: (berthId: string) =>
      void send(async (c) => {
        const near = around(c.db);
        if (near)
          await c.reducers.requestStationBerth({
            stationId: near.host.stationId,
            berthId,
            operationId: createOperationId(),
          });
      }),
    cancelBerth: () =>
      void send((c) =>
        c.reducers.cancelStationBerth({ operationId: createOperationId() }),
      ),
    leaveBerth: () =>
      void send((c) =>
        c.reducers.leaveStationBerth({ operationId: createOperationId() }),
      ),
    dispose: () => clearTimeout(clear),
  };
}
