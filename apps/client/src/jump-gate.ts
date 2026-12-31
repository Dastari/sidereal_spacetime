import { QUANTUM } from "@sidereal/content/ship-fuel";
/**
 * Jump gates and large-ship jump drives as this client may see them (#248): the light and the lamps
 * for the scene, the sky of a jump for the people aboard, and the pilot's panel. Everything comes
 * from accepted rows; nothing here decides.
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
import {
  JUMP_LAND_S,
  jumpThrownAt,
  jumpWaveRuns,
  type JumpWave,
} from "@sidereal/render/environment/jump-wave";
import type { JumpDriveState } from "@sidereal/render/jump-drive";
import type { JumpGateState } from "@sidereal/render/jump-gate";
import { CREDITS } from "@sidereal/content/currencies";
import { isJumpDrivePart } from "@sidereal/content/jump-parts";
import { gateLook, type GateLook } from "@sidereal/content/jump-gates";
import {
  isBackdrop,
  scenicBody,
  SOLAR_SYSTEM,
} from "@sidereal/content/shared-system";
import {
  HOME_SYSTEM,
  NAMED_BODIES,
  STAR_SYSTEMS,
  type SystemBodySeed,
} from "@sidereal/content/star-systems";
import {
  JUMP_DRIVE_EXCLUSION_RADIUS_M,
  JUMP_DRIVE_MAX_RANGE_M,
  JUMP_DRIVE_MIN_POWER_KW,
  JUMP_DRIVE_MIN_RANGE_M,
  checkQuantumFuel,
  formatJumpCooldown,
  isJumpDriveActivePhase,
  jumpPowerText,
  quantumFuelRequiredL,
} from "@sidereal/sim/jump-drive";
import {
  GATE_LANE_M,
  gateAdvice,
  gateWait,
  gateFare,
  gateSizeAdvice,
  gateLaneOf,
  gateThrow,
  gateToWorld,
  gateWayM,
  inGate,
} from "@sidereal/sim/jump-gate";
import { DEFAULT_TRANSIT_DURATIONS_MICROS } from "@sidereal/sim/transit-gate";
import { activeCharacter } from "./character-roster";
import { createOperationId } from "./operation-id";
import { quantumTankDestroyed } from "./quantum-tank";
import { serverSeconds, shipHalfSize, shipSizeClass } from "./station-docking";
import { purse } from "./wallet-service";

/** The panel shows within this distance of a gate (m), and offers the way there from outside the second:
 * the autopilot stops 350 m before a gate and the ship's own radius, and from there the pilot flies. */
const PANEL_RANGE_M = 25_000,
  FLY_THERE_M = 420;
/** The light where a ship comes out begins this long before it, and fades after it (s). */
const ARRIVAL_BEFORE_S = 1.2,
  ARRIVAL_AFTER_S = 1,
  OPENING_S =
    Number(DEFAULT_TRANSIT_DURATIONS_MICROS.jump_gate.openingMicros) / 1e6;

type ArrivalAhead = NonNullable<JumpGateState["beyond"]>;
type Db = DbConnection["db"];
type Gate =
  ReturnType<Db["visibleTransitGates"]["iter"]> extends Iterable<infer Row>
    ? Row
    : never;
type Drive =
  ReturnType<Db["visibleShipJumpDrives"]["iter"]> extends Iterable<infer Row>
    ? Row
    : never;

export interface JumpDriveWaypoint {
  readonly x: number;
  readonly y: number;
}

const BODY_NAMES = new Map(NAMED_BODIES.map((b) => [b.id, b.name]));

const using = (phase: string) =>
  /^(alignment|charging|opening|transit|exit)$/.test(phase);
/** Nothing is far or near for a ship on its way through a gate or by its own drive. */
export const inHyperspace = (db: Db, shipId: string) =>
  [...(db.visibleTransitGates?.iter() ?? [])].some(
    (gate) => gate.activeShipId === shipId && gate.phase === "transit",
  ) ||
  [...(db.visibleShipJumpDrives?.iter() ?? [])].some(
    (drive) => drive.shipId === shipId && drive.phase === "transit",
  );
/** Keep the jump instructions clear through arrival, even once the ship is in the new system. */
export function jumpInProgress(db: Db, shipId: string, leaving?: string) {
  const active = (phase: string, to: string) =>
    using(phase) && (leaving === undefined || (!!to && to !== leaving));
  const drive = db.visibleShipJumpDrives?.shipId.find(shipId);
  if (drive && active(drive.phase, drive.targetSystemId)) return true;
  for (const gate of db.visibleTransitGates?.iter() ?? [])
    if (
      gate.activeShipId === shipId &&
      active(gate.phase, gate.destinationSystemId)
    )
      return true;
  return false;
}
/** From the order on, for everybody aboard: this ship goes to a star system whose stations are not known yet. */
export function leavesSystem(db: Db) {
  const ship = db.visibleShipMotion.shipId.find(
    activeCharacter(db)?.shipId ?? "",
  );
  return !!ship && jumpInProgress(db, ship.shipId, ship.systemId);
}
const secondsIn = (row: { phaseStartedAtMicros: bigint }, now: number) =>
  now - Number(row.phaseStartedAtMicros) / 1e6;
const lengthOf = (row: { phaseDurationMicros: bigint }) =>
  Number(row.phaseDurationMicros) / 1e6;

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
/** Seconds of the server. A page that was reloaded on the way knows only when the travel began; the place of
 * the own ship is always fresh and says how late it is. */
const STEP_MICROS = 50_000n;
function clockOf(
  ship: { serverTick?: bigint } | undefined | null,
  rows: readonly { phaseStartedAtMicros: bigint }[],
) {
  return serverSeconds([
    ...rows.map(({ phaseStartedAtMicros }) => phaseStartedAtMicros),
    ...(ship?.serverTick ? [ship.serverTick * STEP_MICROS] : []),
  ]);
}
/** Where a jump leads: the star system, or the gate at the other end of a way inside one. */
const systemName = (id: string) =>
  id === HOME_SYSTEM
    ? "Bosona"
    : STAR_SYSTEMS.find((system) => system.id === id)?.name;
const endOf = (
  gate: Pick<Gate, "systemId" | "destinationSystemId">,
): string | undefined =>
  gate.destinationSystemId === gate.systemId
    ? undefined
    : systemName(gate.destinationSystemId);
const onTheWay = (
  to: string,
  row: {
    phase: string;
    phaseStartedAtMicros: bigint;
    phaseDurationMicros: bigint;
  },
  now: number,
) => {
  const left = Math.ceil(lengthOf(row) - secondsIn(row, now));
  return row.phase === "transit" && left > 0
    ? `In hyperspace to ${to}. Arrival in ${left} s.`
    : `Arriving at ${to}.`;
};
/** Short travel word for the map while a jump runs, from the same phase and clock as the helm. */
export function jumpTravelStatus(db: Db, shipId: string): string | undefined {
  const drive = db.visibleShipJumpDrives?.shipId?.find(shipId);
  const row =
    drive && using(drive.phase)
      ? drive
      : [...(db.visibleTransitGates?.iter() ?? [])].find(
          (gate) => gate.activeShipId === shipId && using(gate.phase),
        );
  if (!row) return;
  if (row.phase === "alignment" || row.phase === "charging") return "Charging";
  if (row.phase === "opening") return "Opening";
  const ship = db.visibleShipMotion?.shipId?.find(shipId);
  const now = clockOf(ship, [row]);
  const left = Math.ceil(lengthOf(row) - secondsIn(row, now));
  return row.phase === "transit" && left > 0 ? `${left} s` : "Arriving";
}
/** How long the ship was on the way before it comes out, so that the walls run on without a cut. */
let travelled = { key: "", seconds: 0 };
function runOn(
  key: string,
  phase: JumpMoment["phase"],
  length: number,
  before: number,
) {
  if (phase === "travel") travelled = { key, seconds: before + length };
  if (phase === "build-up") return 0;
  if (phase === "travel") return before;
  return travelled.key === key ? travelled.seconds : 0;
}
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
  const length = before
      ? opening + run
      : lengthOf(gate) - (phase === "travel" ? run : 0),
    shown = running ? "build-up" : phase;
  return {
    phase: shown,
    elapsed: running ? opening + since : since - (phase === "travel" ? run : 0),
    length,
    before: runOn(key, shown, length, OPENING_S + run),
    colour: look.light.sky,
    ship: size,
    mouth: { ahead: entered.ahead, radius: look.mouthM },
  };
}

function driveJumpOf(
  db: Db,
  drive: Drive,
  now: number,
): JumpMoment | undefined {
  const phase = PHASES[drive.phase],
    size = shipHalfSize(db, drive.shipId);
  if (!phase || !size) return;
  const length = Math.max(0.001, lengthOf(drive));
  return {
    phase,
    elapsed: Math.max(0, secondsIn(drive, now)),
    length,
    before: runOn(
      `${drive.shipId}|${drive.sequenceId}`,
      phase,
      length,
      OPENING_S,
    ),
    colour: "blue",
    ship: size,
  };
}

const tankOf = ({ tankSize }: Drive) =>
  tankSize === "medium" || tankSize === "large" ? tankSize : undefined;
/** What the drive in the ship itself shows: its charge, its light and the level of its tank. */
export function driveStateOf(
  db: Db,
  drive: Drive,
  now: number,
): JumpDriveState | undefined {
  if (!drive.installed || !drive.own) return;
  const hit = [...(db.ownShipComponentDamage?.iter() ?? [])].find(
      (row) => row.shipId === drive.shipId && isJumpDrivePart(row.componentId),
    ),
    power = db.ownShipPower?.shipId?.find(drive.shipId);
  const share = (a: number, b: number) =>
    b > 0 ? Math.min(1, Math.max(0, a / b)) : 0;
  return {
    phase: drive.phase,
    part: share(secondsIn(drive, now), lengthOf(drive)),
    charge: share(drive.energyChargedMj, drive.energyRequiredMj),
    fuel: share(drive.fuelL, drive.tankCapacityL),
    tank: tankOf(drive),
    // What the server says of the part itself; the reason of the last refusal stays after a repair.
    damaged: !!hit && hit.hp < hit.maxHp / 2,
    destroyed: !!hit && hit.hp <= 0,
    dark: !!power && power.generationW === 0 && power.energyJ === 0,
  };
}

function ownJumpDrive(db: Db) {
  const actor = activeCharacter(db);
  if (!actor?.connected) return;
  const ship = db.visibleShipMotion.shipId.find(actor.shipId);
  if (!ship) return;
  const drive = db.visibleShipJumpDrives?.shipId?.find(ship.shipId);
  if (!drive || !drive.installed || !drive.own) return;
  return { drive, ship };
}

function jumpDriveTarget(
  db: Db,
  ship: { systemId: string; x: number; y: number },
  waypoint?: JumpDriveWaypoint,
) {
  if (waypoint) {
    const dist = Math.hypot(waypoint.x - ship.x, waypoint.y - ship.y);
    if (dist >= JUMP_DRIVE_MIN_RANGE_M && dist <= JUMP_DRIVE_MAX_RANGE_M) {
      return {
        systemId: ship.systemId,
        x: waypoint.x,
        y: waypoint.y,
        name: "Waypoint",
      };
    }
  }
  // The destination comes from the other end of a route on this pilot's map.
  // Its position can change, and seeing just one end does not reveal the other.
  for (const gate of db.visibleTransitGates.iter()) {
    if (
      gate.systemId !== ship.systemId ||
      gate.destinationSystemId === ship.systemId
    )
      continue;
    const end = db.visibleTransitGates.gateId.find(gate.destinationGateId);
    if (!end || end.systemId !== gate.destinationSystemId) continue;
    const { systemId, x, y } = end;
    const distance = Math.hypot(x - ship.x, y - ship.y);
    if (
      distance >= JUMP_DRIVE_MIN_RANGE_M &&
      distance <= JUMP_DRIVE_MAX_RANGE_M
    )
      return { systemId, x, y, name: systemName(systemId) ?? end.name };
  }
}

function clientNearExclusion(
  db: Db,
  ship: { systemId: string; x: number; y: number },
): string | undefined {
  for (const station of db.visibleStations?.iter() ?? []) {
    if (station.systemId !== ship.systemId) continue;
    if (
      Math.hypot(station.x - ship.x, station.y - ship.y) <
      JUMP_DRIVE_EXCLUSION_RADIUS_M
    ) {
      return station.name || "a station";
    }
  }
  for (const gate of db.visibleTransitGates?.iter() ?? []) {
    if (gate.systemId !== ship.systemId) continue;
    if (
      Math.hypot(gate.x - ship.x, gate.y - ship.y) <
      JUMP_DRIVE_EXCLUSION_RADIUS_M
    ) {
      return gate.name || "a jump gate";
    }
  }
  for (const body of db.ownSpaceBodies?.iter() ?? []) {
    if (!isBackdrop(body.kind)) continue;
    if (
      Math.hypot(body.x - ship.x, body.y - ship.y) - body.radius <
      JUMP_DRIVE_EXCLUSION_RADIUS_M
    ) {
      return BODY_NAMES.get(body.id) ?? body.key ?? "a planet";
    }
  }
  return undefined;
}

/** The planets where the own drive leads. Its row does not say where a waypoint lies. */
function driveBeyond(db: Db, drive: Drive) {
  const ship = db.visibleShipMotion.shipId.find(drive.shipId),
    to = ship && jumpDriveTarget(db, ship);
  return to &&
    isJumpDriveActivePhase(drive.phase) &&
    drive.targetSystemId === to.systemId &&
    drive.targetName === to.name
    ? beyondOf(ship.systemId, to.systemId, to)
    : undefined;
}

type Placed = { x: number; y: number; heading: number; way?: number };
/** The waves of one jump that run now. `out` and `into`: where the ship leaves and comes out, for those who
 * could see it there. */
function wavesOf(
  db: Db,
  row: {
    phase: string;
    phaseStartedAtMicros: bigint;
    phaseDurationMicros: bigint;
    sequenceId: bigint;
  },
  now: number,
  jump: { id: string; shipId: string; drive: boolean; own: boolean },
  thrownAt: number,
  out: Placed | undefined,
  into: Placed | undefined,
): JumpWave[] {
  const t = secondsIn(row, now),
    left = t - lengthOf(row),
    { id, ...rest } = jump,
    waves: JumpWave[] = [];
  const add = (
    kind: JumpWave["kind"],
    at: number,
    place: Placed | undefined,
  ) => {
    if (!place || !jumpWaveRuns(kind, at)) return;
    const { x, y, heading, way } = place;
    waves.push({
      ...rest,
      ...{ key: `${id}|${row.sequenceId}|${kind}`, kind },
      ...{ x, y, heading, way, at },
      ship: shipHalfSize(db, jump.shipId) ?? { length: 10, width: 5 },
    });
  };
  if (row.phase === "opening") add("leave", left - thrownAt, out);
  if (row.phase === "transit") {
    add("leave", t - thrownAt, out);
    // It holds at the light until the server says that the ship is out: never a frame without it.
    add("arrive", Math.min(0, left) - JUMP_LAND_S, into);
  }
  if (row.phase === "exit") add("arrive", t - JUMP_LAND_S, into);
  return waves;
}

/** Planets and stars never change and everybody has them on the map, so the scene may have those of the
 * next star system before the ship is there. */
const lookOf = (bodies: readonly Omit<SystemBodySeed, "name">[]) =>
  bodies.map((body) => ({
    ...body,
    ...scenicBody(body),
    ...{ vx: 0, vy: 0, heading: 0, omega: 0 },
  }));
const SYSTEM_LOOKS = new Map([
  [HOME_SYSTEM, lookOf(SOLAR_SYSTEM.bodies)],
  ...STAR_SYSTEMS.map(({ id, bodies }) => [id, lookOf(bodies)] as const),
]);
const beyondOf = (
  from: string,
  to: string,
  place: { x: number; y: number } | undefined,
): ArrivalAhead | undefined =>
  place && {
    x: place.x,
    y: place.y,
    bodies: from === to ? undefined : SYSTEM_LOOKS.get(to),
  };

/** Where the own ship was last: for a moment after it came out its new place is not known yet, and the
 * picture keeps the old one until then. */
let stood: { shipId: string; ship: Placed } | undefined;

/** For the scene, every frame. */
export function jumpGateScene(db: Db):
  | {
      gates: readonly JumpGateState[];
      /** Pressure waves of the jumps near the player, own and others. */
      waves?: readonly JumpWave[];
      /** Other ships that are on their way by their own drive: nobody sees them. */
      gone?: readonly string[];
      jump?: JumpMoment;
      driveTank?: "medium" | "large";
      drive?: JumpDriveState;
      beyond?: ArrivalAhead;
    }
  | undefined {
  const rows: (ReturnType<
    NonNullable<Db["visibleTransitGates"]>["iter"]
  > extends Iterable<infer T>
    ? T
    : never)[] = [];
  if (db.visibleTransitGates) {
    for (const row of db.visibleTransitGates.iter()) {
      if (row.look) rows.push(row);
    }
  }
  const drives: (ReturnType<
    NonNullable<Db["visibleShipJumpDrives"]>["iter"]
  > extends Iterable<infer T>
    ? T
    : never)[] = [];
  if (db.visibleShipJumpDrives) {
    for (const d of db.visibleShipJumpDrives.iter()) drives.push(d);
  }
  if (!rows.length && !drives.length) return;
  const aboard = activeCharacter(db)?.shipId,
    now = clockOf(
      aboard ? db.visibleShipMotion.shipId.find(aboard) : undefined,
      [...rows, ...drives],
    ),
    systemId =
      aboard &&
      (
        db.visibleShipMotion.shipId.find(aboard) ??
        db.visibleStations.stationId.find(aboard)
      )?.systemId;
  let jump: JumpMoment | undefined;
  const waves = rows.flatMap((gate) => {
    const look = gateLook(gate.look),
      shipId = gate.activeShipId,
      own = !!aboard && shipId === aboard,
      to = rows.find(({ gateId }) => gateId === gate.destinationGateId),
      toLook = gateLook(to?.look);
    if (!look || !shipId) return [];
    const light =
      own || gate.systemId === systemId
        ? {
            ...gateToWorld(gate, [0, look.light.atM]),
            heading: gate.heading,
          }
        : undefined;
    // The ship is drawn standing here while the server still brings it out.
    const ship = db.visibleShipMotion.shipId.find(shipId) ?? undefined,
      seen = !!to && !!toLook && (own || to.systemId === systemId),
      lane =
        seen && gate.phase === "exit" && ship
          ? gateLaneOf(to, toLook, ship)
          : GATE_LANE_M,
      stands =
        seen && lane !== undefined
          ? {
              ...gateThrow(to, toLook, JUMP_LAND_S, lane),
              way: own ? undefined : gateWayM(toLook, JUMP_LAND_S),
            }
          : seen
            ? ship
            : undefined;
    return wavesOf(
      db,
      gate,
      now,
      { id: gate.gateId, shipId, drive: false, own },
      jumpThrownAt(look.light.pullS, own),
      light,
      stands ?? (own ? ship : undefined),
    );
  });
  const gone: string[] = [];
  for (const drive of drives) {
    const { shipId } = drive,
      own = shipId === aboard,
      seen = db.visibleShipMotion.shipId.find(shipId);
    if (own && seen) stood = { shipId, ship: seen };
    const ship =
      seen ?? (own && stood?.shipId === shipId ? stood.ship : undefined);
    if (!ship) continue;
    // Its row does not say where a ship of others comes out, only that it did.
    const into = own || drive.phase === "exit" ? ship : undefined;
    if (!own && drive.phase === "transit") gone.push(shipId);
    waves.push(
      ...wavesOf(
        db,
        drive,
        now,
        { id: shipId, shipId, drive: true, own },
        0,
        ship,
        into,
      ),
    );
  }
  let gateBeyond: ArrivalAhead | undefined;
  const gates = rows.flatMap((gate) => {
    const from = rows.find(
        ({ destinationGateId }) => destinationGateId === gate.gateId,
      ),
      look = gateLook(gate.look),
      beyond = beyondOf(
        gate.systemId,
        gate.destinationSystemId,
        rows.find(({ gateId }) => gateId === gate.destinationGateId),
      );
    if (look && aboard && gate.activeShipId === aboard) {
      jump = jumpOf(db, gate, look, now);
      if (using(gate.phase) && beyond)
        gateBeyond = { ...beyond, committed: true };
    }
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
      beyond,
    };
  });
  const own = aboard ? drives.find((d) => d.shipId === aboard) : undefined;
  if (!jump && own) jump = driveJumpOf(db, own, now);
  const driveTank = own?.installed ? tankOf(own) : undefined;
  if (!gates.length && !jump && !own && !waves.length && !gone.length) return;
  return {
    ...{ gates, waves, gone, jump, driveTank },
    drive: own && driveStateOf(db, own, now),
    beyond: gateBeyond ?? (own && driveBeyond(db, own)),
  };
}

/** This gate, or without one the gate the pilot's ship uses now or the nearest one. */
export function gateNear(db: Db, gateId?: string) {
  const actor = activeCharacter(db),
    ship = actor?.connected && db.visibleShipMotion.shipId.find(actor.shipId);
  if (!ship) return;
  let near: { gate: Gate; look: GateLook; rangeM: number } | undefined;
  for (const gate of db.visibleTransitGates.iter()) {
    const look = gateLook(gate.look);
    if (!look || gate.systemId !== ship.systemId) continue;
    if (gateId !== undefined && gate.gateId !== gateId) continue;
    const mine = gate.activeShipId === ship.shipId && using(gate.phase),
      rangeM = mine ? 0 : Math.hypot(gate.x - ship.x, gate.y - ship.y);
    if (rangeM < (near?.rangeM ?? (gateId ? Infinity : PANEL_RANGE_M)))
      near = { gate, look, rangeM };
  }
  return near && { ...near, ship };
}

/** What the ship itself lacks for a jump, the first thing first (#1208). The server checks the same
 * when the pilot starts. */
export function jumpDriveMissing(db: Db, drive: Drive): string | undefined {
  const { shipId } = drive;
  if (driveStateOf(db, drive, 0)?.destroyed)
    return "The jump drive is destroyed. Repair it first.";
  if (!tankOf(drive)) return "The jump drive has no quantum fuel tank.";
  if (quantumTankDestroyed(db, shipId))
    return "The quantum fuel tank is destroyed. Repair it first.";
  if (drive.powerAvailableKw < JUMP_DRIVE_MIN_POWER_KW)
    return jumpPowerText(drive.powerAvailableKw);
  return undefined;
}

/** Parting Shot: whether the next jump leaves the guns their power. Unset until it is learned. */
const keepsGuns = (db: Db) =>
  [...(db.ownAbilities?.iter() ?? [])].find(
    ({ ability }) => ability === "parting-shot",
  )?.armed;
export const setKeepsGuns = (c: DbConnection, on: boolean) =>
  c.reducers.setSkillChoice({ ability: "parting-shot", on });
function jumpDrivePanel(
  db: Db,
  own: NonNullable<ReturnType<typeof ownJumpDrive>>,
  request: { pending: boolean; error: string },
  waypoint?: JumpDriveWaypoint,
): DockingPanelState {
  const { drive, ship } = own,
    target = jumpDriveTarget(db, ship, waypoint),
    rangeM = target ? Math.hypot(target.x - ship.x, target.y - ship.y) : 0,
    destination = drive.targetName || target?.name || "the destination",
    now = clockOf(ship, [drive]),
    nowMicros = BigInt(Math.round(now * 1e6));
  const state = (
    title: string,
    tone: NonNullable<DockingPanelState["gate"]>["tone"],
    text: string,
    command?: { id: GateCommand; text: string },
  ): DockingPanelState => ({
    station: "Jump drive",
    rangeM,
    phase: "",
    free: [],
    berthId: "",
    queue: 0,
    pending: request.pending,
    error: request.error || undefined,
    gate: {
      ...{ title, tone, text, command },
      guns: isJumpDriveActivePhase(drive.phase) ? undefined : keepsGuns(db),
    },
  });

  if (drive.phase === "charging") {
    const share = drive.energyRequiredMj
      ? Math.min(1, drive.energyChargedMj / drive.energyRequiredMj)
      : 0;
    return state(
      "Charging",
      "wait",
      `To ${destination}. Stay at the helm. Energy ${Math.floor(share * 10) * 10} %.`,
      { id: "stop", text: "Stop" },
    );
  }
  if (drive.phase === "opening") {
    return state("Opening", "ready", `Opening jump to ${destination}.`);
  }
  if (drive.phase === "transit" || drive.phase === "exit") {
    return state("On the way", "ready", onTheWay(destination, drive, now));
  }
  const missing = jumpDriveMissing(db, drive);
  if (missing) return state("Not ready", "wait", missing);
  if (drive.phase === "cooldown" && drive.cooldownUntilMicros > nowMicros) {
    return state(
      "Cooling",
      "wait",
      `Ready again in ${formatJumpCooldown(drive.cooldownUntilMicros - nowMicros)}.`,
    );
  }

  if (!target)
    return state(
      "Choose a destination",
      "wait",
      "Set a waypoint on the map to use the jump drive.",
    );
  const nearObstacle = clientNearExclusion(db, ship);
  if (nearObstacle) {
    return state("", "wait", `Move at least 20 km away from ${nearObstacle}.`);
  }
  const neededL = quantumFuelRequiredL(drive.shipMassKg, rangeM, QUANTUM),
    fuel = checkQuantumFuel(drive.fuelL, neededL);
  if (!fuel.ok) {
    return state("", "wait", fuel.text!);
  }
  const needDisp = Math.max(1, Math.round(neededL)),
    availDisp = Math.floor(drive.fuelL),
    summary = fuel.oneWayOnly
      ? `To ${target.name}. ${needDisp} l of ${availDisp} l quantum fuel. Enough to go, not to come back.`
      : `To ${target.name}. ${needDisp} l of ${availDisp} l quantum fuel.`;
  return state("Ready", "ready", summary, {
    id: "open",
    text: "Start jump drive",
  });
}

/** For the HUD, at the helm of a ship with a jump drive. Near a gate the drive has nothing to say:
 * it does not start there. */
export function jumpDriveHud(
  db: Db,
  pilot: boolean,
  request: { pending: boolean; error: string },
  waypoint?: JumpDriveWaypoint,
): DockingPanelState | undefined {
  const own = pilot ? ownJumpDrive(db) : undefined;
  if (!own || (!isJumpDriveActivePhase(own.drive.phase) && gateNear(db)))
    return;
  return jumpDrivePanel(db, own, request, waypoint);
}

export interface GateState {
  /** Its state in a word; empty while the way there is what counts. */
  title: string;
  tone: "ready" | "wait" | "stop";
  /** What is missing, or what goes on. */
  text: string;
  /** The star system, or the gate at the other end inside this one. */
  leadsTo: string;
  /** Credits for this ship; undefined while nobody asks. */
  fare?: number;
  command?: { id: GateCommand; text: string };
  approach?: NonNullable<DockingPanelState["approach"]>;
  /** The autopilot can still bring the ship nearer to the place before the light. */
  away: boolean;
}
/** One gate as the pilot of this ship finds it, for its window. */
export function gateState(db: Db, gateId?: string): GateState | undefined {
  const near = gateNear(db, gateId);
  if (!near) return;
  const { gate, look, rangeM, ship } = near,
    out = db.visibleTransitGates.gateId.find(gate.destinationGateId),
    mine = gate.activeShipId === ship.shipId,
    arriving = !!out && out.activeShipId === ship.shipId && using(out.phase),
    wait = gateWait(gate, look),
    distanceM = Math.hypot(wait.x - ship.x, wait.y - ship.y);
  const state = (
    title: string,
    tone: GateState["tone"],
    text: string,
    command?: GateState["command"],
    fare?: number,
  ): GateState => ({
    title,
    tone,
    text,
    command,
    fare,
    leadsTo: endOf(gate) || out?.name || "another gate",
    away: rangeM > look.waitM * 1.5,
    approach:
      rangeM > 0 && rangeM < 2000 && !mine && !arriving
        ? {
            text,
            distanceM,
            speedMs: Math.hypot(ship.vx, ship.vy),
            offsetM: inGate(gate, ship).side - GATE_LANE_M,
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
          onTheWay(
            endOf(gate) || out?.name || "the other gate",
            gate,
            clockOf(ship, [gate]),
          ),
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
      : { fare: 0, short: 0 };
  const tooLarge =
    sizeClass && gateSizeAdvice(look, sizeClass, gateLook(out?.look));
  if (tooLarge) return state("", "stop", tooLarge + ".");
  if (short)
    return state(
      "",
      "wait",
      `You need ${short} more credits.`,
      undefined,
      fare,
    );
  // The rear of a queue can be inside the gate's alignment window. Opening
  // it would cancel the pilot before the server rejects the occupied lane.
  const order = db.ownShipAutopilot?.iter().next().value;
  if (
    order?.active &&
    order.stage !== "Stopping" &&
    order.shipId === ship.shipId &&
    order.reason &&
    Math.hypot(order.goalX - wait.x, order.goalY - wait.y) < 1
  )
    return state("Waiting", "wait", order.reason + ".", undefined, fare);
  if (rangeM > FLY_THERE_M)
    return state("", "ready", "", { id: "fly", text: "Fly to the gate" }, fare);
  const missing = gateAdvice(gate, look, ship);
  return missing
    ? state("", "wait", `${missing}.`, undefined, fare)
    : state("Ready", "ready", "", { id: "open", text: "Open the gate" }, fare);
}

/** What the pilot asks of this gate, or without one of the ship's own jump drive. `send` runs one request at a time. */
export const createGateCommand =
  (
    send: (run: (c: DbConnection) => Promise<unknown>) => void,
    /** Without a point: the autopilot lets go of the ship. */
    flyTo: (point?: { x: number; y: number }) => void,
    getWaypoint?: () => JumpDriveWaypoint | undefined,
  ) =>
  (command: GateCommand, of?: string) =>
    send(async (c) => {
      const near = of ? gateNear(c.db, of) : undefined;
      if (near) {
        const { gate, look, ship } = near,
          operationId = createOperationId(),
          { gateId } = gate;
        if (command === "fly") flyTo(gateWait(gate, look));
        else if (command === "open") {
          // Else it would fly back to the old goal on the other side.
          flyTo();
          await c.reducers.requestShipTransit({
            operationId,
            gateId,
            shipId: ship.shipId,
          });
        } else await c.reducers.cancelShipTransit({ operationId, gateId });
        return;
      }
      const own = of ? undefined : ownJumpDrive(c.db);
      if (!own) return;
      const { ship } = own,
        operationId = createOperationId();
      if (command === "open") {
        const target = jumpDriveTarget(c.db, ship, getWaypoint?.());
        if (!target) return;
        flyTo();
        await c.reducers.requestShipJumpDrive({
          operationId,
          shipId: ship.shipId,
          targetSystemId: target.systemId,
          targetX: target.x,
          targetY: target.y,
          targetName: target.name,
        });
      } else if (command === "stop") {
        await c.reducers.cancelShipJumpDrive({
          operationId,
          shipId: ship.shipId,
        });
      }
    });
