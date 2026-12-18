/**
 * EVA and ship-logic presentation and input for the game client (wiki `Systems/EVA`,
 * `Systems/Ship Logic`). Pure: reads the own EVA view, `visible_ship_logic` and the own ship pose,
 * returns what the renderer and the HUD need, and maps keys to the ordinary `set_intent` row. The
 * server owns every position, door and button state; nothing here is authority.
 *
 * Same-plane model: a spacewalker in the loaded ship's frame (`local`) is drawn on the deck plane
 * next to the ship in the ordinary deck view; far away (`free`) the top-down space view follows it.
 */
import { EVA_SUIT_RESOURCES } from "@sidereal/sim/eva-suit";
import {
  EVA,
  pointVelocity,
  prefabEvaModel,
  rotate,
  worldToShip,
  wrapAngle,
  type EvaShipModel,
  type ShipPose,
} from "@sidereal/sim/eva";
import {
  inChamber,
  inDoorway,
  reachablePanel,
  shipLogicModel,
  type ShipLogicModel,
} from "@sidereal/sim/ship-logic-model";
import { readShipPrefab } from "@sidereal/content/ship-prefab";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import type { CrewAppearance } from "@sidereal/render/crew/appearance";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabIdOfExterior } from "@sidereal/sim/ship-exterior";

export interface EvaBodyRow {
  characterId: string;
  phase: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  heading: number;
  anchorShipId: string;
  localX: number;
  localY: number;
  localHeading: number;
  forward: number;
  strafe: number;
  turn: number;
  walking: boolean;
  exitShipId: string;
  visitId: string;
  deckId: string;
  returnEndsMicros: bigint;
  stranded: boolean;
}
export interface VisibleEvaRow {
  characterId: string;
  name: string;
  phase: string;
  x: number;
  y: number;
  heading: number;
  anchorShipId: string;
  localX: number;
  localY: number;
  localHeading: number;
  forward: number;
  strafe: number;
  turn: number;
  walking: boolean;
  cycling: boolean;
  dead: boolean;
  connected: boolean;
  appearanceJson: string;
  equipmentJson: string;
  aimActive: boolean;
  aimAngle: number;
  shotSequence: bigint;
  shotX: number;
  shotY: number;
  shotStruck: boolean;
}
export interface ShipLogicRow {
  shipId: string;
  deviceId: string;
  kind: string;
  state: string;
  light: string;
  open: boolean;
  endsMicros: bigint;
  pressedMicros: bigint;
}

interface PrefabModels {
  eva: EvaShipModel;
  logic: ShipLogicModel | null;
}
const models = new Map<string, PrefabModels | null>();
const publishedModels = new Map<string, PrefabModels>();
/** Immutable published geometry, never an unoccupied ship's private instance document. */
export function publishedExteriorModels(
  assetId: string,
  revision: bigint,
): PrefabModels | null {
  const id = prefabIdOfExterior(assetId);
  const doc = id ? prefabById(id) : undefined;
  if (!doc || BigInt(doc.revision) !== revision) return null;
  const key = `${id}@${revision}`;
  let result = publishedModels.get(key);
  if (!result) {
    const catalog = defaultPrefabComponentCatalog();
    result = {
      eva: prefabEvaModel(doc, catalog),
      logic: shipLogicModel(doc, catalog),
    };
    publishedModels.set(key, result);
  }
  return result;
}

/** Target-frame interaction from accepted exterior rows while physically in EVA. */
export function exteriorButtonAction(input: {
  body: EvaBodyRow | undefined;
  motions: Iterable<ShipPose & { shipId: string }>;
  descriptions: Iterable<{
    shipId: string;
    publishedExteriorAssetId: string;
    appearanceRevision: bigint;
  }>;
  rows: Iterable<ShipLogicRow>;
}): EvaAction {
  const { body } = input;
  if (!body || body.phase !== "local" || !body.anchorShipId) return;
  const motion = [...input.motions].find((r) => r.shipId === body.anchorShipId);
  const description = [...input.descriptions].find(
    (r) => r.shipId === body.anchorShipId,
  );
  if (!motion || !description) return;
  const model = publishedExteriorModels(
    description.publishedExteriorAssetId,
    description.appearanceRevision,
  );
  if (!model) return;
  const at = worldToShip(motion, [body.x, body.y]);
  if (!model.logic) return;
  const action = logicButtonAction({
    shipId: body.anchorShipId,
    logic: model.logic,
    outside: at,
  });
  return action?.kind === "button" &&
    [...input.rows].some(
      (r) =>
        r.shipId === action.shipId &&
        r.deviceId === action.deviceId &&
        r.kind === "button",
    )
    ? action
    : undefined;
}

export function exteriorLogicPresentation(
  descriptions: Iterable<{
    shipId: string;
    publishedExteriorAssetId: string;
    appearanceRevision: bigint;
  }>,
  rows: Iterable<ShipLogicRow>,
) {
  const out = new Map<
    string,
    {
      doors: ReadonlyMap<string, boolean>;
      panels: ReadonlyMap<string, { state: string; light: string }>;
    }
  >();
  let rowsByShip: Map<string, ShipLogicRow[]> | undefined;
  for (const row of rows) {
    if (!rowsByShip) rowsByShip = new Map();
    let list = rowsByShip.get(row.shipId);
    if (!list) {
      list = [];
      rowsByShip.set(row.shipId, list);
    }
    list.push(row);
  }
  for (const description of descriptions) {
    const logic = publishedExteriorModels(
      description.publishedExteriorAssetId,
      description.appearanceRevision,
    )?.logic;
    if (!logic) continue;
    const accepted = rowsByShip?.get(description.shipId);
    const doors = new Map<string, boolean>();
    const panels = new Map<string, { state: string; light: string }>();
    if (accepted && accepted.length > 0) {
      for (let i = 0; i < logic.doors.length; i++) {
        const door = logic.doors[i]!;
        if (!door.exterior) continue;
        for (let j = 0; j < accepted.length; j++) {
          const r = accepted[j]!;
          if (r.kind === "door" && r.deviceId === door.deviceId) {
            doors.set(door.doorId, r.open);
            break;
          }
        }
      }
      for (let i = 0; i < logic.panels.length; i++) {
        const panel = logic.panels[i]!;
        if (panel.side !== "exterior") continue;
        for (let j = 0; j < accepted.length; j++) {
          const r = accepted[j]!;
          if (r.kind === "button" && r.deviceId === panel.deviceId) {
            panels.set(panel.deviceId, { state: r.state, light: r.light });
            break;
          }
        }
      }
    }
    out.set(description.shipId, { doors, panels });
  }
  return out;
}
function modelsOfDocument(documentJson: string | undefined) {
  if (!documentJson) return null;
  if (models.has(documentJson)) return models.get(documentJson)!;
  if (models.size > 8) models.clear();
  let out: PrefabModels | null = null;
  try {
    const binding = (
      JSON.parse(documentJson) as {
        prefab?: { document?: unknown; catalog?: unknown };
      }
    ).prefab;
    if (binding && typeof binding === "object") {
      const doc = readShipPrefab(binding.document);
      const catalog = prefabComponentCatalogFor(String(binding.catalog));
      out = {
        eva: prefabEvaModel(doc, catalog),
        logic: shipLogicModel(doc, catalog),
      };
    }
  } catch {
    out = null;
  }
  models.set(documentJson, out);
  return out;
}
/** EVA geometry of a construction instance document (prefab ships only), cached per document. */
export const evaModelOfDocument = (documentJson: string | undefined) =>
  modelsOfDocument(documentJson)?.eva ?? null;
/** Ship logic geometry (panels, doors) of a construction instance document, or null. */
export const logicModelOfDocument = (documentJson: string | undefined) =>
  modelsOfDocument(documentJson)?.logic ?? null;

/** Deck floor top above the ship datum (m): the walking elevation. */
const DECK_FLOOR_M = 0.1875;

export interface EvaScene {
  /** Render clip family: floating (zero-g). `maglocked` is reserved for mag boots aboard. */
  phase: "free" | "maglocked";
  /** In the loaded ship's frame (same plane): drawn in the deck view like a crewmate. */
  local: boolean;
  /** Own-ship-local position and heading (ship convention). */
  localX: number;
  localY: number;
  localHeading: number;
  elevation: number;
  forward: number;
  strafe: number;
  turn: number;
  walking: boolean;
  cycling: boolean;
}

/**
 * A body in the loaded ship's frame: a body in that ship's frame uses its accepted local point;
 * any other body is the world pose transformed by the accepted ship pose (both rows come from the
 * same server tick, so the relative pose is consistent while the ship moves). Same plane: the body
 * floats just above deck height.
 */
export function evaScene(
  body: Pick<
    EvaBodyRow,
    | "phase"
    | "x"
    | "y"
    | "heading"
    | "anchorShipId"
    | "localX"
    | "localY"
    | "localHeading"
    | "forward"
    | "strafe"
    | "turn"
    | "walking"
  >,
  ship: ShipPose & { id: string },
): EvaScene {
  const local =
    (body.phase === "local" || body.phase === "maglocked") &&
    body.anchorShipId === ship.id;
  const p = local
    ? ([body.localX, body.localY] as [number, number])
    : worldToShip(ship, [body.x, body.y]);
  return {
    phase: "free",
    local,
    localX: p[0],
    localY: p[1],
    localHeading: local
      ? body.localHeading
      : wrapAngle(body.heading - ship.heading),
    elevation: DECK_FLOOR_M + EVA.floatElevationM,
    forward: body.forward,
    strafe: 0,
    turn: 0,
    walking: false,
    cycling: false,
  };
}

/** The aboard location the owner keeps while outside (the server's read-only home location). */
export function evaHomeVisit(
  body: EvaBodyRow | undefined,
  actor: { id: string; shipId: string } | undefined,
) {
  if (!body || !actor || !body.visitId || body.exitShipId !== actor.shipId)
    return undefined;
  return {
    characterId: actor.id,
    visitId: body.visitId,
    instanceId: actor.shipId,
    deckId: body.deckId,
    revision: 0n,
    standingElevationM: DECK_FLOOR_M,
  };
}

export type EvaAction =
  | { kind: "button"; shipId: string; deviceId: string; label: string }
  | undefined;

const BUTTON_LABELS: Record<string, string> = {
  cycle: "Cycle airlock",
  open_outer: "Open airlock (outer door)",
  open_inner: "Open airlock (inner door)",
};

/**
 * What E does at a wall button: the nearest panel on the right side within reach (from the deck:
 * interior panels; from space in the ship's frame: exterior panels). The server rechecks all of it.
 */
export function logicButtonAction(input: {
  shipId: string | undefined;
  logic: ShipLogicModel | null;
  aboard?: readonly [number, number];
  outside?: readonly [number, number];
  rows?: readonly ShipLogicRow[];
}): EvaAction {
  const { shipId, logic } = input;
  if (!shipId || !logic) return;
  const at = input.aboard ?? input.outside;
  if (!at) return;
  const panel = reachablePanel(
    logic,
    at,
    input.aboard ? "interior" : "exterior",
  );
  if (!panel) return;
  const wire = logic.graph.wires.get(`${panel.deviceId}.pressed`)?.[0];
  const port = wire?.port;
  const controller = input.rows?.find(
    (r) =>
      r.shipId === shipId &&
      r.deviceId === wire?.device &&
      r.kind === "airlock-controller",
  );
  // Button presses are ignored by the interlock during a cycle. Do not
  // offer a no-op or invite the player to reverse a completed cycle.
  if (
    controller?.state === "depressurising" ||
    controller?.state === "pressurising"
  )
    return;
  if (controller && (port === "open_inner" || port === "open_outer")) {
    const target = logic.graph.wires.get(
      `${controller.deviceId}.${port === "open_inner" ? "inner" : "outer"}`,
    )?.[0]?.device;
    if (
      input.rows?.some(
        (row) => row.shipId === shipId && row.deviceId === target && row.open,
      )
    )
      return;
  }
  const nextDoor =
    port === "cycle" && controller
      ? controller.state === "vacuum"
        ? "Open inner door"
        : "Open outer hatch"
      : undefined;
  return {
    kind: "button",
    shipId,
    deviceId: panel.deviceId,
    label: nextDoor || (port && BUTTON_LABELS[port]) || "Press button",
  };
}

/** Report the actual interlock state until the actor walks through the hatch,
 * even when they have moved beyond reach of the panel. */
export function airlockNotice(
  rows: readonly ShipLogicRow[],
  shipId: string | undefined,
  logic: ShipLogicModel | null,
  at: readonly [number, number] | undefined,
) {
  if (!shipId || !logic || !at) return;
  for (const chamber of logic.chambers) {
    const id = chamber.controllerId;
    const controller = rows.find(
      (r) =>
        r.shipId === shipId &&
        r.deviceId === id &&
        r.kind === "airlock-controller",
    );
    if (!controller) continue;
    const leaving = controller.state === "depressurising";
    const cycling = leaving || controller.state === "pressurising";
    const inside = inChamber(chamber, at);
    const device = logic.graph.wires.get(
      `${id}.${leaving ? "inner" : "outer"}`,
    )?.[0]?.device;
    if (inside && controller.state === "pressurised") {
      const outer = logic.doors.find((d) => d.deviceId === device);
      if (outer && inDoorway(outer, at))
        return {
          title: "Outer hatch closed",
          lines: ["Use the chamber wall panel to cycle out."],
        };
    }
    if (cycling && !controller.endsMicros) {
      const door = logic.doors.find((d) => d.deviceId === device);
      const blocking = door && inDoorway(door, at);
      if (inside || blocking)
        return {
          title: leaving ? "Inner door blocked" : "Outer hatch blocked",
          lines: [
            blocking
              ? "Step clear of the doorway to finish cycling."
              : "Waiting for the doorway to clear.",
          ],
        };
    } else if (inside && cycling)
      return {
        title: leaving ? "Depressurising" : "Pressurising",
        lines: [
          leaving
            ? "The outer hatch will open automatically."
            : "The inner door will open automatically.",
        ],
      };
    else if (
      inside &&
      controller.state === "vacuum" &&
      rows.some((r) => r.shipId === shipId && r.deviceId === device && r.open)
    )
      return {
        title: "Outer hatch open",
        lines: [
          "Walk through the hatch to exit.",
          "Use the panel to return to the ship.",
        ],
      };
  }
}

/** Door id → open, for the loaded ship's logic-actuated doors (renderer door leaves). */
export function logicDoorStates(
  rows: Iterable<ShipLogicRow>,
  shipId: string | undefined,
  logic: ShipLogicModel | null,
): Map<string, boolean> {
  const out = new Map<string, boolean>();
  if (!shipId || !logic) return out;
  const byDevice = new Map<string, ShipLogicRow>();
  for (const r of rows) if (r.shipId === shipId) byDevice.set(r.deviceId, r);
  for (const d of logic.doors) {
    const row = byDevice.get(d.deviceId);
    out.set(d.doorId, !!row?.open);
  }
  return out;
}
/** Button device id → status light, for the loaded ship (renderer panels). */
export function logicPanelLights(
  rows: Iterable<ShipLogicRow>,
  shipId: string | undefined,
): Map<string, { light: string; pressedMicros: number }> {
  const out = new Map<string, { light: string; pressedMicros: number }>();
  if (!shipId) return out;
  for (const r of rows)
    if (r.shipId === shipId && r.kind === "button")
      out.set(r.deviceId, {
        light: r.light,
        pressedMicros: Number(r.pressedMicros),
      });
  return out;
}

const pressed = (keys: ReadonlySet<string>, code: string) =>
  Number(keys.has(code));

/**
 * Keys to the ordinary input row while outside: WASD is the jetpack thrust direction, screen
 * relative. `screenToFrame` maps it into the body's frame: the deck camera's ship-local mapping
 * while in the ship's frame, the north-up world mapping while free.
 */
export function evaIntent(
  keys: ReadonlySet<string>,
  active: boolean,
  blocked: boolean,
  screenToFrame: (h: number, v: number) => { dx: number; dy: number },
) {
  const none = { throttle: 0, turn: 0, dx: 0, dy: 0, sprint: false };
  if (blocked || !active) return none;
  const vertical = pressed(keys, "KeyW") - pressed(keys, "KeyS");
  const horizontal = pressed(keys, "KeyD") - pressed(keys, "KeyA");
  if (!vertical && !horizontal) return none;
  const d = screenToFrame(horizontal, vertical);
  return { ...none, dx: d.dx, dy: d.dy };
}

/**
 * Facing target of the suit IFCS from the pointer's aim angle (combat convention, own-ship frame:
 * 0 = +Y, clockwise): a heading in the body's frame (ship-local while riding along, world while
 * free).
 */
export function evaFacingFromAim(
  aimLocal: number,
  local: boolean,
  shipHeading: number,
): number {
  return wrapAngle(local ? -aimLocal : shipHeading - aimLocal);
}

/**
 * Jetpack intent from the keys, relative to a facing (any direction is reachable by pointing, not
 * only eight). Stabilised: `facing` is the pointer; W/S toward/away from it, A/D strafe. Free
 * (Newtonian): `facing` is the body's current heading; W/S along it, A/D yaw torque, Shift+A/D
 * strafe. Returns the frame direction and the yaw command.
 */
export function evaThrustFromKeys(
  keys: ReadonlySet<string>,
  facing: number,
  blocked: boolean,
  free = false,
) {
  const none = { throttle: 0, turn: 0, dx: 0, dy: 0, sprint: false };
  if (blocked) return none;
  const forward = pressed(keys, "KeyW") - pressed(keys, "KeyS");
  const side = pressed(keys, "KeyD") - pressed(keys, "KeyA");
  const shift = keys.has("ShiftLeft") || keys.has("ShiftRight");
  const turn = free && !shift ? -side : 0;
  const strafe = free && !shift ? 0 : side;
  if (!forward && !strafe) return { ...none, turn };
  const len = Math.hypot(forward, strafe);
  const f = [-Math.sin(facing), Math.cos(facing)],
    r = [Math.cos(facing), Math.sin(facing)];
  return {
    ...none,
    turn,
    dx: (f[0] * forward + r[0] * strafe) / len,
    dy: (f[1] * forward + r[1] * strafe) / len,
  };
}

/** Screen direction to a world direction for the top-down EVA camera (north-up). */
export function screenToWorldTopDown(
  h: number,
  v: number,
): { dx: number; dy: number } {
  const len = Math.hypot(h, v);
  return len < 1e-9 ? { dx: 0, dy: 0 } : { dx: h / len, dy: v / len };
}
/** Screen direction (north-up top-down camera) to a ship-local direction. */
export function screenToShipTopDown(
  h: number,
  v: number,
  shipHeading: number,
): { dx: number; dy: number } {
  const len = Math.hypot(h, v);
  if (len < 1e-9) return { dx: 0, dy: 0 };
  const local = rotate([h / len, v / len], -shipHeading);
  return { dx: local[0], dy: local[1] };
}

/** World aim angle (combat convention: 0 = +Y, clockwise) from an own-ship-local aim angle. */
export const worldAimAngle = (localAngle: number, shipHeading: number) =>
  wrapAngle(localAngle - shipHeading);
export const localAimAngle = (worldAngle: number, shipHeading: number) =>
  wrapAngle(worldAngle + shipHeading);

/** Capacities come from the same suit rules used by the service panel. */
export function evaReserves(suit: {
  oxygenLitres: number;
  powerJ: number;
  propellantKg: number;
}) {
  return {
    oxygenLitres: {
      current: suit.oxygenLitres,
      max: EVA_SUIT_RESOURCES.maxOxygenLitres,
    },
    batteryKJ: {
      current: suit.powerJ / 1000,
      max: EVA_SUIT_RESOURCES.maxPowerJ / 1000,
    },
    propellantKg: {
      current: suit.propellantKg,
      max: EVA_SUIT_RESOURCES.maxPropellantKg,
    },
  };
}

/** Keep the critical state first in the compact HUD, even without a ship pose. */
export function evaStatusLabel(
  body: EvaBodyRow,
  ship: ShipPose | undefined,
  nowMicros: bigint,
  suit?: { mode: string; helmetSealed: boolean; sealIntegrity: number },
) {
  if (body.returnEndsMicros > 0n) {
    const left = Number(body.returnEndsMicros - nowMicros) / 1e6;
    return `Rescue in ${Math.max(0, Math.ceil(left))} s`;
  }
  if (body.stranded) return "EVA · Stranded";
  if (
    suit &&
    (!suit.helmetSealed ||
      suit.sealIntegrity < EVA_SUIT_RESOURCES.minSealIntegrity)
  )
    return "EVA · Seal compromised";
  const mode = !suit
    ? "EVA"
    : suit.mode === "free"
      ? "EVA · Free"
      : "EVA · Stabilised";
  const [vx, vy] = ship ? pointVelocity(ship, [body.x, body.y]) : [0, 0];
  const speed = Math.hypot(body.vx - vx, body.vy - vy);
  return `${mode} · ${speed.toFixed(1)} m/s`;
}

export const EVA_HELP =
  "Stabilised: mouse faces, W/S toward/away, A/D strafe · X free (Newtonian): W/S thrust, A/D spin, Shift+A/D strafe · E button · V combat";

/** Other EVA bodies as own-ship-local remote crew states (the renderer draws them like crewmates). */
export function evaBodiesForScene(
  rows: Iterable<VisibleEvaRow>,
  ownId: string,
  ship: (ShipPose & { id: string }) | undefined,
  look: (
    appearanceJson: string,
    equipmentJson: string,
  ) => { crewAppearance: CrewAppearance; heldItem: string | null },
) {
  if (!ship) return [];
  const out = [];
  for (const row of rows) {
    if (row.characterId === ownId) continue;
    const { crewAppearance, heldItem } = look(
      row.appearanceJson,
      row.equipmentJson,
    );
    const scene = evaScene(row, ship);
    const shot = worldToShip(ship, [row.shotX, row.shotY]);
    out.push({
      id: row.characterId,
      name: row.name,
      localX: scene.localX,
      localY: scene.localY,
      elevation: scene.elevation,
      connected: row.connected,
      sprinting: false,
      seated: false,
      dead: row.dead,
      aimActive: row.aimActive,
      aimAngle: row.aimActive ? localAimAngle(row.aimAngle, ship.heading) : 0,
      shotSequence: row.shotSequence,
      shot: row.shotSequence
        ? { x: shot[0], y: shot[1], struck: row.shotStruck }
        : undefined,
      appearance: crewAppearance,
      heldItem,
      eva: scene,
    });
  }
  return out;
}
