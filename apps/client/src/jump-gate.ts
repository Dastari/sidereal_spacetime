/**
 * Jump gates as this client may see them (#248): the light and the lamps for the scene, the sky of a jump
 * for the people aboard, and the pilot's panel. Everything comes from accepted rows; nothing here decides.
 */
import type { DbConnection } from "@sidereal/net";
import type {
  DockingPanelState,
  GateCommand,
} from "@sidereal/canvas-ui/docking-panel";
import {
  JUMP_ENTRY_S,
  type JumpMoment,
} from "@sidereal/render/environment/jump-look";
import type { JumpGateState } from "@sidereal/render/jump-gate";
import { CREDITS } from "@sidereal/content/currencies";
import { gateLook, type GateLook } from "@sidereal/content/jump-gates";
import {
  gateAdvice,
  gateApproach,
  gateFare,
  gateWait,
  inGate,
} from "@sidereal/sim/jump-gate";
import { DEFAULT_TRANSIT_DURATIONS_MICROS } from "@sidereal/sim/transit-gate";
import { activeCharacter } from "./character-roster";
import { createOperationId } from "./operation-id";
import { serverSeconds, shipHalfSize, shipSizeClass } from "./station-docking";
import { purse } from "./wallet-service";

/** The panel shows within this distance of a gate (m), and offers the way there from outside the second. */
const PANEL_RANGE_M = 25_000,
  FLY_THERE_M = 250;
/** The light where a ship comes out begins this long before it, and fades after it (s). */
const ARRIVAL_BEFORE_S = 1.2,
  ARRIVAL_AFTER_S = 1,
  OPENING_S =
    Number(DEFAULT_TRANSIT_DURATIONS_MICROS.jump_gate.openingMicros) / 1e6;

type Db = DbConnection["db"];
type Gate =
  ReturnType<Db["visibleTransitGates"]["iter"]> extends Iterable<infer Row>
    ? Row
    : never;

const using = (phase: string) =>
  /^(alignment|charging|opening|transit|exit)$/.test(phase);
const secondsIn = (gate: Gate, now: number) =>
  now - Number(gate.phaseStartedAtMicros) / 1e6;
const lengthOf = (gate: Gate) => Number(gate.phaseDurationMicros) / 1e6;

function arrivingLight(from: Gate | undefined, now: number) {
  if (!from) return 0;
  const t = secondsIn(from, now);
  if (from.phase === "exit") return 1;
  if (from.phase === "transit")
    return Math.max(0, 1 - (lengthOf(from) - t) / ARRIVAL_BEFORE_S);
  return from.phase === "cooldown" ? Math.max(0, 1 - t / ARRIVAL_AFTER_S) : 0;
}

const PHASES: Partial<Record<string, JumpMoment["phase"]>> = {
  opening: "build-up",
  transit: "travel",
  exit: "exit",
};
/** Distance to the light when the ship last was in front of it: the server moves the ship after that. */
let entered = { key: "", ahead: 0 };
function jumpOf(
  db: Db,
  gate: Gate,
  look: GateLook,
  now: number,
): JumpMoment | undefined {
  const phase = PHASES[gate.phase],
    size = shipHalfSize(db, gate.activeShipId),
    ship = db.visibleShipMotion.shipId.find(gate.activeShipId);
  if (!phase || !size || !ship) return;
  const key = `${gate.gateId}|${gate.sequenceId}`,
    // A gate with a run brings the ship to the light first: that belongs to the time before the travel.
    run = Math.max(0, look.light.pullS - JUMP_ENTRY_S),
    since = Math.max(0, secondsIn(gate, now)),
    running = phase === "travel" && since < run,
    before = phase === "build-up" || running,
    opening = phase === "build-up" ? lengthOf(gate) : OPENING_S;
  if (before || entered.key !== key)
    entered = {
      key,
      ahead: Math.max(0, look.light.atM - inGate(gate, ship).along),
    };
  return {
    phase: running ? "build-up" : phase,
    elapsed: running ? opening + since : since - (phase === "travel" ? run : 0),
    length: before
      ? opening + run
      : lengthOf(gate) - (phase === "travel" ? run : 0),
    colour: look.light.sky,
    ship: size,
    mouth: { ahead: entered.ahead, radius: look.mouthM },
  };
}

/** For the scene, every frame. */
export function jumpGateScene(
  db: Db,
): { gates: readonly JumpGateState[]; jump?: JumpMoment } | undefined {
  const rows = [...db.visibleTransitGates.iter()].filter(({ look }) => look);
  if (!rows.length) return;
  const now = serverSeconds(
      rows.map(({ phaseStartedAtMicros }) => phaseStartedAtMicros),
    ),
    aboard = activeCharacter(db)?.shipId,
    systemId =
      aboard &&
      (
        db.visibleShipMotion.shipId.find(aboard) ??
        db.visibleStations.stationId.find(aboard)
      )?.systemId;
  let jump: JumpMoment | undefined;
  const gates = rows.flatMap((gate) => {
    const from = rows.find(
        ({ destinationGateId }) => destinationGateId === gate.gateId,
      ),
      look = gateLook(gate.look);
    if (look && aboard && gate.activeShipId === aboard)
      jump = jumpOf(db, gate, look, now);
    // The other gate of a pair may stand in another star system.
    if (systemId && gate.systemId !== systemId) return [];
    return {
      id: gate.gateId,
      look: gate.look,
      factionId: gate.factionPaletteId,
      x: gate.x,
      y: gate.y,
      heading: gate.heading,
      phase: gate.phase,
      elapsed: Math.max(0, secondsIn(gate, now)),
      length: lengthOf(gate),
      busy: !!from && using(from.phase),
      arriving: arrivingLight(from, now),
      shipId: gate.activeShipId,
    };
  });
  return { gates, jump };
}

/** The gate the pilot's ship uses now, or the nearest one. */
function gateNear(db: Db) {
  const actor = activeCharacter(db),
    ship = actor?.connected && db.visibleShipMotion.shipId.find(actor.shipId);
  if (!ship) return;
  let near: { gate: Gate; look: GateLook; rangeM: number } | undefined;
  for (const gate of db.visibleTransitGates.iter()) {
    const look = gateLook(gate.look);
    if (!look || gate.systemId !== ship.systemId) continue;
    const mine = gate.activeShipId === ship.shipId && using(gate.phase),
      rangeM = mine ? 0 : Math.hypot(gate.x - ship.x, gate.y - ship.y);
    if (rangeM < (near?.rangeM ?? PANEL_RANGE_M)) near = { gate, look, rangeM };
  }
  return near && { ...near, ship };
}

/** For the HUD, while the player is in the pilot seat near a gate. */
export function gatePanel(
  db: Db,
  pilot: boolean,
  request: { pending: boolean; error: string },
): DockingPanelState | undefined {
  const near = pilot ? gateNear(db) : undefined;
  if (!near) return;
  const { gate, look, rangeM, ship } = near,
    out = db.visibleTransitGates.gateId.find(gate.destinationGateId),
    mine = gate.activeShipId === ship.shipId,
    arriving = !!out && out.activeShipId === ship.shipId && using(out.phase),
    wait = gateWait(gate, look),
    distanceM = Math.hypot(wait.x - ship.x, wait.y - ship.y);
  const state = (
    title: string,
    tone: NonNullable<DockingPanelState["gate"]>["tone"],
    text: string,
    command?: { id: GateCommand; text: string },
  ): DockingPanelState => ({
    station: gate.name,
    rangeM,
    phase: "",
    free: [],
    berthId: "",
    queue: 0,
    pending: request.pending,
    error: request.error || undefined,
    gate: { title, tone, text, command },
    approach:
      rangeM > 0 && rangeM < 2000 && !mine && !arriving
        ? {
            text,
            distanceM,
            speedMs: Math.hypot(ship.vx, ship.vy),
            offsetM: inGate(gate, ship).side,
          }
        : undefined,
  });
  if (/fault|power_loss/.test(gate.phase))
    return state("Out of order", "stop", "This gate is out of order.");
  if (mine)
    switch (gate.phase) {
      case "alignment":
      case "charging": {
        const share = gate.energyRequiredMj
          ? Math.min(1, gate.energyChargedMj / gate.energyRequiredMj)
          : 0;
        return state(
          "Charging",
          "wait",
          `Stay in front of the gate. Energy ${Math.floor(share * 10) * 10} %.`,
          { id: "stop", text: "Stop" },
        );
      }
      case "opening":
        return state("Opening", "ready", "The gate takes your ship.");
      case "transit":
      case "exit":
        return state(
          "On the way",
          "ready",
          `To ${out?.name ?? "the other gate"}.`,
        );
    }
  if (arriving) return state("Arriving", "ready", "Coming out of the gate.");
  if (using(gate.phase) || (out && using(out.phase)))
    return state("In use", "wait", "Another ship is on its way. Wait here.");
  if (gate.phase !== "standby")
    return state("Cooling", "wait", "The gate is ready again in a moment.");
  const sizeClass = shipSizeClass(db, ship.shipId),
    money = purse({ db }, CREDITS)?.balance,
    { fare, short } = sizeClass
      ? gateFare(look.fares, sizeClass, gate.systemId, money ?? Infinity)
      : { fare: 0, short: 0 },
    leads = `Leads to ${out?.name ?? "another gate"}. ${fare ? `${fare} credits` : "Free"}.`;
  if (rangeM > FLY_THERE_M)
    return state("", "ready", leads, { id: "fly", text: "Fly to the gate" });
  const missing = short
    ? `You need ${short} more credits`
    : gateAdvice(gate, look, ship);
  return missing
    ? state("", "wait", `${missing}.`)
    : state("Ready", "ready", leads, { id: "open", text: "Open the gate" });
}

/** What the pilot asks of the gate. `send` runs one request at a time. */
export const createGateCommand =
  (
    send: (run: (c: DbConnection) => Promise<unknown>) => void,
    /** Without a point: the autopilot lets go of the ship. */
    flyTo: (point?: { x: number; y: number }) => void,
  ) =>
  (command: GateCommand) =>
    send(async (c) => {
      const near = gateNear(c.db);
      if (!near) return;
      const { gate, look, ship } = near,
        operationId = createOperationId(),
        { gateId } = gate;
      if (command === "fly") flyTo(gateApproach(gate, look, ship));
      else if (command === "open") {
        // Else it would fly back to the old goal on the other side.
        flyTo();
        await c.reducers.requestShipTransit({
          operationId,
          gateId,
          shipId: ship.shipId,
        });
      } else await c.reducers.cancelShipTransit({ operationId, gateId });
    });
