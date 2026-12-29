/**
 * EVA and ship-logic presentation and input for the game client (wiki `Systems/EVA`,
 * `Systems/Ship Logic`). Pure: reads the own EVA view, `visible_ship_logic` and the own ship pose,
 * returns what the renderer and the HUD need, and maps keys to the ordinary `set_intent` row. The
 * server owns every position, door and button state; nothing here is authority.
 *
 * Same-plane model: a spacewalker in the loaded ship's frame (`local`) is drawn on the deck plane
 * next to the ship in the ordinary deck view; far away (`free`) the top-down space view follows it.
 */
import type { PrefabShipBinding } from "./container-selection";
import type { HullButton } from "@sidereal/sim/structure/from-ship";
import type { ContextNotice } from "@sidereal/canvas-ui";
import { playerControls } from "./player-input";
import {
  evaMissingNames,
  isVisoredHelmet,
} from "@sidereal/content/crew-wardrobe";
import { EVA_SUIT_RESOURCES } from "@sidereal/sim/eva-suit";
import { characterEffects } from "@sidereal/sim/progression";
import {
  EVA,
  hullEdgeDistance,
  pointVelocity,
  shipToWorld,
  prefabEvaModel,
  rotate,
  worldToShip,
  wrapAngle,
  type EvaShipModel,
  type P2,
  type ShipPose,
} from "@sidereal/sim/eva";
import {
  inChamber,
  inDoorway,
  reachablePanel,
  shipLogicModel,
  type ShipLogicModel,
} from "@sidereal/sim/ship-logic-model";
import {
  sharedShipPrefab,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { readFurnishingOverrides } from "@sidereal/content/wayfarer-furnishings";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import type { CrewAppearance } from "@sidereal/render/crew/appearance";
import { publishedPrefab } from "@sidereal/content/prefabs";
import { SHIP_BUILD_CATALOG_REVISION } from "@sidereal/content/ship-components-source";
import {
  defaultPrefabComponentCatalog,
  prefabComponentCatalogAt,
} from "@sidereal/content/ship-prefab-catalog";
import {
  prefabIdOfExterior,
  exteriorSwapsOf,
  applyExteriorSwaps,
} from "@sidereal/sim/ship-exterior";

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

export interface PrefabModels {
  sizeClass: ShipPrefabDocumentV1["sizeClass"];
  eva: EvaShipModel;
  logic: ShipLogicModel | null;
  /** The plan it was made from. */
  plan?: HullPlan;
}
type HullPlan = Pick<PrefabShipBinding, "doc" | "catalog">;
/** With the plan it was made from: from outside nobody gets the document of the ship itself. */
interface PublishedModels extends PrefabModels {
  ship: PrefabShipBinding;
}
const models = new Map<string, PrefabModels | null>();
const publishedModels = new Map<string, PublishedModels>();
/** Immutable published geometry, never an unoccupied ship's private instance document. */
export function publishedExteriorModels(
  assetId: string,
  revision: bigint,
): PublishedModels | null {
  const id = prefabIdOfExterior(assetId);
  const base = id ? publishedPrefab(id, revision) : undefined;
  if (!base) return null;
  const key = `${assetId}@${base.revision}`;
  let result = publishedModels.get(key);
  if (!result) {
    // Use the same public hull and fitted parts as the remote exterior.
    const swaps = exteriorSwapsOf(assetId);
    const doc = swaps ? applyExteriorSwaps(base, swaps) : base;
    const catalog = swaps
      ? prefabComponentCatalogAt(SHIP_BUILD_CATALOG_REVISION)
      : defaultPrefabComponentCatalog();
    result = {
      sizeClass: doc.sizeClass,
      eva: prefabEvaModel(doc, catalog),
      logic: shipLogicModel(doc, catalog),
      plan: { doc, catalog },
      ship: { doc, catalog, furnishings: readFurnishingOverrides(undefined) },
    };
    if (publishedModels.size >= 256)
      publishedModels.delete(publishedModels.keys().next().value!);
    publishedModels.set(key, result);
  }
  return result;
}

type HullButtonRule =
  (typeof import("@sidereal/sim/structure/button"))["hullButton"];
let hullButton: HullButtonRule | undefined, asked: unknown;
/** Where a button lies on the plates of a hull. The rules of the hulls load with the ships. */
function buttonOn(
  { doc, catalog }: PrefabShipBinding,
  logic: ShipLogicModel,
  deviceId: string,
): HullButton | undefined {
  asked ??= import("@sidereal/sim/structure/button")
    .then((m) => (hullButton = m.hullButton))
    .catch(() => (asked = undefined));
  const panel = logic.panels.find((p) => p.deviceId === deviceId);
  return panel && hullButton?.(doc, catalog, panel);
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
    ? {
        ...action,
        hull: {
          pose: motion,
          logic: model.logic,
          button: buttonOn(model.ship, model.logic, action.deviceId),
        },
      }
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
      fields: ReadonlySet<string>;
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
    const { doors, fields } = logicDoorStates(
      accepted ?? [],
      description.shipId,
      logic,
      true,
    );
    const panels = new Map<string, { state: string; light: string }>();
    if (accepted && accepted.length > 0) {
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
    out.set(description.shipId, { doors, fields, panels });
  }
  return out;
}
export function modelsOfDocument(documentJson: string | undefined) {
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
      const doc = sharedShipPrefab(binding.document, String(binding.catalog));
      const catalog = prefabComponentCatalogFor(String(binding.catalog));
      out = {
        sizeClass: doc.sizeClass,
        eva: prefabEvaModel(doc, catalog),
        logic: shipLogicModel(doc, catalog),
        plan: { doc, catalog },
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
/** The plan of a ship on whose hull hands could lie, of the same document. */
export const hullPlanOfDocument = (documentJson: string | undefined) =>
  modelsOfDocument(documentJson)?.plan;
/** Ship logic geometry (panels, doors) of a construction instance document, or null. */
export const logicModelOfDocument = (documentJson: string | undefined) =>
  modelsOfDocument(documentJson)?.logic ?? null;

/** Deck floor top above the ship datum (m): the walking elevation. */
const DECK_FLOOR_M = 0.1875;

export interface EvaScene {
  /** Clip family. Suits on a pad apron use the same standing clips as boots aboard. */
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
    phase: body.phase === "bay" ? "maglocked" : "free",
    ...(body.phase === "bay" && { upright: true }),
    local,
    localX: p[0],
    localY: p[1],
    localHeading: local
      ? body.localHeading
      : wrapAngle(body.heading - ship.heading),
    elevation: body.phase === "bay" ? 0 : DECK_FLOOR_M + EVA.floatElevationM,
    forward: body.forward,
    strafe: body.strafe,
    turn: body.turn,
    walking: body.phase === "bay" && body.walking,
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
  | {
      kind: "button";
      shipId: string;
      deviceId: string;
      label: string;
      /** Shown in place of the label while the person stands in the way of the door it closes. */
      step?: string;
      cycle?: boolean;
      cycleSide?: "inner" | "outer";
      /** The button is on the other side of a shut lock door: where that door is. */
      door?: readonly [number, number];
      /** Published wiring for the actual panel target, including on other hulls. */
      airlock?: {
        controllerId: string;
        room: string;
        outerId?: string;
        controllerLight: boolean;
      };
      /** From space: the ship it is on, where that floats now. */
      hull?: { pose: ShipPose; logic: ShipLogicModel; button?: HullButton };
    }
  | undefined;

/** A context action must lead from the reachable panel to this door.
 * A cycle reverses direction with chamber pressure. Never substitute a nearby button. */
export function doorPanelAction(
  logic: ShipLogicModel | null,
  action: EvaAction,
  doorId: string,
): EvaAction {
  if (!logic || !action) return;
  const door = logic.doors.find((d) => d.doorId === doorId);
  if (!door) return;
  for (const wire of logic.graph.wires.get(action.deviceId + ".pressed") ??
    []) {
    if (wire.device === door.deviceId) return action;
    const target =
      wire.port === "cycle"
        ? action.cycleSide
        : wire.port === "open_inner"
          ? "inner"
          : wire.port === "open_outer"
            ? "outer"
            : undefined;
    if (
      target &&
      logic.graph.wires
        .get(wire.device + "." + target)
        ?.some((w) => w.device === door.deviceId)
    )
      return action;
  }
}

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
  const shut = (id: string) =>
    !!input.rows?.some(
      (r) => r.shipId === shipId && r.deviceId === id && !r.open,
    );
  const panel = reachablePanel(
    logic,
    at,
    input.aboard ? "interior" : "exterior",
    shut,
  );
  if (!panel) return;
  const action = panelAction(logic, shipId, panel.deviceId, input.rows);
  const step =
    input.aboard &&
    closingStep(logic, shipId, action, input.aboard, input.rows);
  const chamber =
      input.aboard && logic.chambers.find(({ room }) => room === panel.room),
    door =
      chamber && !inChamber(chamber, at)
        ? logic.doors.find(
            (d) => !d.exterior && shut(d.deviceId) && inDoorway(d, at),
          )?.center
        : undefined;
  return action && { ...action, ...(step && { step }), ...(door && { door }) };
}

/** The button already works in the doorway of the door it closes, and that door never closes on a
 * body. Say so before the press, not only while the airlock waits. */
function closingStep(
  logic: ShipLogicModel,
  shipId: string,
  action: EvaAction,
  at: readonly [number, number],
  rows?: readonly ShipLogicRow[],
) {
  const id = action?.airlock?.controllerId;
  if (!id || !action.cycleSide) return;
  const device = logic.graph.wires.get(
    `${id}.${action.cycleSide === "inner" ? "outer" : "inner"}`,
  )?.[0]?.device;
  const door = logic.doors.find((d) => d.deviceId === device);
  if (
    !door ||
    !inDoorway(door, at) ||
    !rows?.some((r) => r.shipId === shipId && r.deviceId === device && r.open)
  )
    return;
  // Cycle buttons are in the chamber, so further in is clear of either door.
  return "Step further inside";
}

function panelAction(
  logic: ShipLogicModel,
  shipId: string,
  deviceId: string,
  rows?: readonly ShipLogicRow[],
): EvaAction {
  const wire = logic.graph.wires.get(`${deviceId}.pressed`)?.[0];
  const port = wire?.port;
  const controller = rows?.find(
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
  const opens =
    port === "open_inner"
      ? "inner"
      : port === "open_outer" ||
          (port === "cycle" && controller?.state === "pressurised")
        ? "outer"
        : undefined;
  // At a station or another ship the hatch stands open with air on both sides.
  if (controller && opens) {
    const target = logic.graph.wires.get(`${controller.deviceId}.${opens}`)?.[0]
      ?.device;
    if (
      rows?.some(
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
  const chamber = logic.chambers.find((c) => c.controllerId === wire?.device);
  return {
    kind: "button",
    shipId,
    deviceId,
    ...(port === "cycle"
      ? {
          cycle: true,
          cycleSide: controller
            ? controller.state === "vacuum"
              ? ("inner" as const)
              : ("outer" as const)
            : undefined,
        }
      : {}),
    label: nextDoor || (port && BUTTON_LABELS[port]) || "Press button",
    airlock: chamber && {
      controllerId: chamber.controllerId,
      room: chamber.room,
      outerId: logic.graph.wires.get(`${chamber.controllerId}.outer`)?.[0]
        ?.device,
      controllerLight: !!logic.graph.wires
        .get(`${chamber.controllerId}.light`)
        ?.some((link) => link.device === deviceId && link.port === "light"),
    },
  };
}

/** Keep the wired operation visible on approach. Only the actual nearby
 * button can be pressed. Duplicate labels on opposite panels share one row. */
export function doorPanelCommands(
  logic: ShipLogicModel | null,
  nearby: EvaAction,
  doorId: string,
  shipId: string | undefined,
  rows: readonly ShipLogicRow[],
) {
  const entries = new Map<
    string,
    { id: string; label: string; enabled: boolean }
  >();
  if (!logic || !shipId) return [];
  for (const panel of logic.panels) {
    if (panel.side !== "interior") continue;
    const active =
      nearby?.shipId === shipId && nearby.deviceId === panel.deviceId;
    const command = doorPanelAction(
      logic,
      active ? nearby : panelAction(logic, shipId, panel.deviceId, rows),
      doorId,
    );
    if (!command || entries.get(command.label)?.enabled) continue;
    entries.set(command.label, {
      id: "panel:" + panel.deviceId,
      label: command.label,
      enabled: active,
    });
  }
  return [...entries.values()];
}

/** Only what somebody in the airlock has to do. The panel of the airlock shows its phase and its time,
 * and an open hatch is seen. */
export function airlockNotice(
  rows: readonly ShipLogicRow[],
  shipId: string | undefined,
  logic: ShipLogicModel | null,
  at: readonly [number, number] | undefined,
): ContextNotice | undefined {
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
      const open = rows.some(
        (r) => r.shipId === shipId && r.deviceId === device && r.open,
      );
      if (outer && !open && inDoorway(outer, at))
        return {
          title: "Outer hatch closed",
          icon: "airlock",
          lines: [
            logicButtonAction({ shipId, logic, aboard: at, rows })?.cycle
              ? `Press ${playerControls.word("interact")} to cycle out. Stay clear of the inner door.`
              : "Move to the chamber wall panel to cycle out.",
          ],
        };
    }
    if (cycling && !controller.endsMicros) {
      const door = logic.doors.find((d) => d.deviceId === device);
      const blocking = door && inDoorway(door, at);
      if (inside || blocking)
        return {
          title: leaving ? "Inner door blocked" : "Outer hatch blocked",
          ...{ icon: "airlock", tone: "warning" },
          lines: [
            !blocking
              ? "Waiting for the doorway to clear."
              : !leaving
                ? "Step further inside to let the hatch close."
                : inside
                  ? "Step into the airlock to let the door close."
                  : "Step back to let the airlock door close.",
          ],
        };
    }
  }
}

/** Readouts only. A door's lock does not decide a character's admission. */
export function doorReadings(
  rows: readonly ShipLogicRow[],
  shipId: string | undefined,
  model: ShipLogicModel | null,
) {
  const result = new Map<string, string>();
  if (!shipId || !model) return result;
  const devices = new Map(
    rows.filter((r) => r.shipId === shipId).map((r) => [r.deviceId, r]),
  );
  for (const door of model.doors) {
    const r = devices.get(door.deviceId);
    const reading =
      r?.kind !== "door"
        ? "Unknown"
        : r.open
          ? r.light === "field"
            ? "Open · Field active"
            : "Open"
          : r.state === "locked"
            ? "Locked"
            : r.state === "closed"
              ? "Closed · Unlocked"
              : "Unknown";
    result.set(door.doorId, reading);
  }
  for (const chamber of model.chambers) {
    const r = devices.get(chamber.controllerId);
    if (
      r?.kind !== "airlock-controller" ||
      !["pressurising", "depressurising"].includes(r.state)
    )
      continue;
    for (const side of ["inner", "outer"]) {
      for (const wire of model.graph.wires.get(
        chamber.controllerId + "." + side,
      ) ?? []) {
        const door = model.doors.find((d) => d.deviceId === wire.device);
        if (door && devices.get(wire.device)?.kind === "door")
          result.set(door.doorId, r.endsMicros ? "Cycling" : "Blocked");
      }
    }
  }
  return result;
}

/** Public hull anchors only. An EVA body may be in a different ship frame
 * from its home. Never read an unoccupied ship's private deck document. */
export function exteriorHatches(input: {
  reference: ShipPose & { id: string };
  body?: EvaBodyRow;
  descriptions: Iterable<{
    shipId: string;
    publishedExteriorAssetId: string;
    appearanceRevision: bigint;
  }>;
  motions: Iterable<ShipPose & { shipId: string }>;
  rows: readonly ShipLogicRow[];
}) {
  const { body, reference, rows } = input;
  if (!body) return [];
  const out: {
    x: number;
    y: number;
    nx: number;
    ny: number;
    status: string;
  }[] = [];
  const visible = new Set(
    rows.filter((r) => r.kind === "door").map((r) => r.shipId),
  );
  const motions = new Map(Array.from(input.motions, (m) => [m.shipId, m]));
  for (const desc of input.descriptions) {
    const id = desc.shipId;
    if (!visible.has(id)) continue;
    const pose = id === reference.id ? reference : motions.get(id);
    if (!pose) continue;
    const model = publishedExteriorModels(
      desc.publishedExteriorAssetId,
      desc.appearanceRevision,
    );
    if (!model?.logic) continue;
    const states = doorReadings(rows, id, model.logic);
    for (const entry of model.eva.entries) {
      if (!entry.airlock) continue;
      const status = states.get(entry.id);
      if (!status || status === "Unknown") continue;
      const world = shipToWorld(pose, entry.hatch);
      if (Math.hypot(world[0] - body.x, world[1] - body.y) > 45) continue;
      const [x, y] = worldToShip(reference, world);
      const [nx, ny] = rotate(entry.normal, pose.heading - reference.heading);
      out.push({ x, y, nx, ny, status });
    }
  }
  return out;
}

/** Map accepted device IDs to geometry IDs. A mechanical opening alone never implies power. */
export function logicDoorStates(
  rows: Iterable<ShipLogicRow>,
  shipId: string | undefined,
  logic: ShipLogicModel | null,
  exteriorOnly = false,
) {
  const doors = new Map<string, boolean>();
  const fields = new Set<string>();
  let outerOpen = false;
  if (!shipId || !logic) return { doors, fields, outerOpen };
  const byDevice = new Map<string, ShipLogicRow>();
  for (const r of rows)
    if (r.shipId === shipId && r.kind === "door") byDevice.set(r.deviceId, r);
  for (const d of logic.doors) {
    if (exteriorOnly && !d.exterior) continue;
    const row = byDevice.get(d.deviceId);
    if (exteriorOnly && !row) continue;
    doors.set(d.doorId, !!row?.open);
    if (d.exterior && row?.open) {
      outerOpen = true;
      if (row.light === "field") fields.add(d.doorId);
    }
  }
  return { doors, fields, outerOpen };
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

/** How long somebody with these skills holds their breath: the same sum as on the server. */
export const breathSeconds = (nodes: Iterable<string>) =>
  (Number(EVA_SUIT_RESOURCES.breathReserveMicros) / 1000 +
    characterEffects([...nodes]).breathMs) /
  1000;

/** Keep the critical state first in the compact HUD, even without a ship pose. */
export function suitWarning(
  suit:
    | {
        helmetSealed: boolean;
        sealIntegrity: number;
        exposureDueMicros: bigint;
        oxygenLitres: number;
        powerJ: number;
      }
    | undefined,
  outside: boolean,
  worn: readonly { slot: string; id: string }[] = [],
  /** The server has just shut the visor (`visorClosedItself`). */
  closedItself = false,
  /** Seconds this character can hold their breath (`breathSeconds`). */
  breathS?: number,
) {
  if (!suit) return;
  const exposed = suit.exposureDueMicros > 0n;
  const danger = outside || exposed;
  const missing = danger ? evaMissingNames(worn) : [];
  const open =
    !suit.helmetSealed &&
    worn.some((i) => i.slot === "helmet" && isVisoredHelmet(i.id));
  const reason = missing.length
    ? `Missing ${missing[0]}${missing.length > 1 ? ` +${missing.length - 1}` : ""}`
    : suit.sealIntegrity < EVA_SUIT_RESOURCES.minSealIntegrity
      ? "Seal damaged"
      : suit.oxygenLitres <= 0
        ? "Oxygen empty"
        : suit.powerJ <= 0
          ? "Suit unpowered"
          : exposed
            ? "No breathable air"
            : open
              ? "Visor open"
              : undefined;
  const due = suit.exposureDueMicros;
  if (closedItself)
    return reason && danger
      ? { reason: `Visor closed · ${reason}`, danger, due, breathS }
      : {
          reason: "No air · Visor closed by itself",
          danger: false,
          due,
          note: true,
        };
  if (!reason) return;
  // An open visor in good air is no fault: it closes by itself when the air goes.
  return { reason, danger, due, note: open && !danger, breathS };
}

/** The owner's own command raises the suit revision; the server's automatic closing does not. */
export const visorClosedItself = (
  before:
    | { characterId: string; helmetSealed: boolean; revision: bigint }
    | undefined,
  now:
    | { characterId: string; helmetSealed: boolean; revision: bigint }
    | undefined,
) =>
  !!before &&
  !!now &&
  before.characterId === now.characterId &&
  !before.helmetSealed &&
  now.helmetSealed &&
  before.revision === now.revision;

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
  if (body.phase === "bay") return "EVA · On foot";
  if (suit && !suit.helmetSealed) return "EVA · Helmet not sealed";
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

let plates: typeof import("@sidereal/sim/structure/skin") | undefined,
  platesAsked: unknown;
/** The plate that hands find before a body. The rules of the hulls load with the first of them. */
function plateBefore({ doc, catalog }: HullPlan, at: P2) {
  platesAsked ??= import("@sidereal/sim/structure/skin")
    .then((m) => (plates = m))
    .catch(() => (platesAsked = undefined));
  // The outside of the hull is worked out over some pictures: until then the hands are free (#1904).
  const since = performance.now();
  return plates?.evaBodyModelAhead(
    doc,
    catalog,
    () => performance.now() - since >= 2,
  )
    ? plates.hullAtHands(doc, catalog, at)
    : undefined;
}
/** How far from the middle of a body its hands reach a hull, metres. */
const HULL_REACH_M = EVA.bodyRadiusM + 0.5;
/** Whoever passes faster than this does not hold on, metres a second. */
const HOLD_MPS = 1.6;
/**
 * The nearest point of the hull beside a body that is not on its way past it, in the frame of the
 * loaded ship: it rights itself there, and its hands hold on while the jets are off.
 */
export function hullBeside(
  body: Pick<
    EvaBodyRow,
    "phase" | "x" | "y" | "anchorShipId" | "vx" | "vy" | "localX" | "localY"
  >,
  ship: ShipPose & { id: string },
  /** The hull of a ship in sight, and where that is. */
  hullOf: (shipId: string) =>
    | {
        hull: Pick<EvaShipModel, "hull">;
        plan?: HullPlan;
        pose?: ShipPose | null;
      }
    | null
    | undefined,
): { x: number; y: number } | undefined {
  const { anchorShipId } = body;
  if (body.phase === "free" || !anchorShipId) return undefined;
  const own = anchorShipId === ship.id,
    of = hullOf(anchorShipId),
    pose = own ? ship : of?.pose;
  if (!of || !pose) return undefined;
  const [vx, vy] = pointVelocity(pose, [body.x, body.y]);
  if (Math.hypot(body.vx - vx, body.vy - vy) > HOLD_MPS) return undefined;
  const at: P2 = own
      ? [body.localX, body.localY]
      : worldToShip(of.pose!, [body.x, body.y]),
    edge = of.plan ? plateBefore(of.plan, at) : hullEdgeDistance(of.hull, at);
  if (!edge || edge.distance > HULL_REACH_M) return undefined;
  const [x, y] = own
    ? edge.point
    : worldToShip(ship, shipToWorld(of.pose!, [...edge.point]));
  return { x, y };
}

/** Other EVA bodies as own-ship-local remote crew states (the renderer draws them like crewmates). */
export function evaBodiesForScene(
  rows: Iterable<VisibleEvaRow>,
  ownId: string,
  ship: (ShipPose & { id: string }) | undefined,
  look: (
    appearanceJson: string,
    equipmentJson: string,
  ) => { crewAppearance: CrewAppearance; heldItem: string | null },
  hullOf?: Parameters<typeof hullBeside>[2],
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
      eva: {
        ...scene,
        hull: hullOf && !row.dead ? hullBeside(row, ship, hullOf) : undefined,
      },
    });
  }
  return out;
}

/** Pointer directions are displayed relative to the loaded ship. Server suit
 * intent follows the current EVA anchor, which can be a different vessel. */
export function evaControlFrame(
  body: Pick<EvaBodyRow, "phase" | "anchorShipId" | "heading" | "localHeading">,
  ship: { id: string; heading: number } | undefined,
) {
  const local =
    !!body.anchorShipId &&
    (body.phase === "local" || body.phase === "maglocked");
  const shipHeading = ship?.heading ?? 0;
  if (!local) return { heading: body.heading, pointerOffset: shipHeading };
  const pointerOffset =
    body.anchorShipId === ship?.id
      ? 0
      : wrapAngle(shipHeading - (body.heading - body.localHeading));
  return { heading: body.localHeading, pointerOffset };
}
