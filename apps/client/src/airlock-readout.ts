import type { AirlockStatus } from "@sidereal/canvas-ui";
import { inChamber, type ShipLogicModel } from "@sidereal/sim/ship-logic-model";
import type { EvaAction, EvaBodyRow, ShipLogicRow } from "./eva";

interface AirlockInput {
  actor?: {
    id: string;
    connected: boolean;
    shipId: string;
    localX: number;
    localY: number;
  };
  visit?: { characterId: string; instanceId: string; deckId: string };
  body?: Pick<EvaBodyRow, "characterId" | "phase" | "anchorShipId">;
  action: EvaAction;
  logic: ShipLogicModel | null;
  rows: readonly ShipLogicRow[];
  atmosphere: Iterable<{
    shipId: string;
    compartmentId: string;
    pressureKpa: number;
    breathable: boolean;
    updatedMicros: bigint;
  }>;
  native: Iterable<{
    id: string;
    deckId: string;
    chamberPressurePa: number;
    innerFraction: number;
    outerFraction: number;
    innerCanService: boolean;
    outerCanService: boolean;
    manualServiceActive: boolean;
  }>;
}

/** Resolve the panel's chamber, including from the hall. Without a panel,
 * keep the readout while standing inside the chamber. Never retain another
 * ship's readings across an EVA, visit or access transition. */
export function airlockReadout({
  actor,
  visit,
  body,
  action,
  logic,
  rows,
  atmosphere,
  native,
}: AirlockInput): AirlockStatus | undefined {
  if (!actor?.connected) return;
  const shipId = body ? body.anchorShipId : actor.shipId;
  if (!shipId || (action && action.shipId !== shipId)) return;
  if (body) {
    if (
      body.characterId !== actor.id ||
      body.phase !== "local" ||
      !action?.airlock
    )
      return;
  } else {
    if (visit?.characterId !== actor.id || visit.instanceId !== shipId) return;
    // The native manual lock exposes service reach and actual door fractions,
    // but no pressure-cycle timer or direction of travel.
    for (const a of native) {
      if (
        a.id !== shipId ||
        a.deckId !== visit.deckId ||
        !(a.innerCanService || a.outerCanService || a.manualServiceActive)
      )
        continue;
      const door =
        a.innerFraction > 0
          ? "Inner"
          : a.outerFraction > 0
            ? "Outer"
            : undefined;
      const opening = Math.max(a.innerFraction, a.outerFraction);
      const percent = opening < 0.01 ? "<1" : Math.floor(100 * opening);
      return {
        phase: door
          ? `${door} door · ${percent}%`
          : a.manualServiceActive
            ? "Manual service"
            : "Doors closed",
        pressureKpa: a.chamberPressurePa / 1000,
      };
    }
  }

  const chamber =
    action?.airlock ??
    logic?.chambers.find((c) => inChamber(c, [actor.localX, actor.localY]));
  if (!chamber) return;
  const device = (id: string | undefined, kind: string) =>
    rows.find(
      (r) => r.shipId === shipId && r.deviceId === id && r.kind === kind,
    );
  let status: AirlockStatus;
  if (body && action) {
    // Exterior visibility grants only the public light and hatch position.
    // Do not infer direction, deadline or interior access from the light.
    const panel = device(action.deviceId, "button");
    if (!panel) return;
    const door = device(action.airlock?.outerId, "door");
    if (action.airlock?.controllerLight && panel.light === "amber")
      status = { phase: "Cycling", warning: true };
    else if (door)
      status = { phase: door.open ? "Outer hatch open" : "Outer hatch closed" };
    else return;
  } else {
    const controller = device(chamber.controllerId, "airlock-controller");
    if (!controller) return;
    switch (controller.state) {
      case "pressurised":
        status = { phase: "Pressurised" };
        break;
      case "vacuum":
        status = { phase: "Vacuum", warning: true };
        break;
      case "pressurising":
      case "depressurising": {
        const cycleMicros = logic?.graph.devices.get(
          chamber.controllerId,
        )?.cycleMicros;
        status = {
          phase:
            controller.state === "pressurising"
              ? "Pressurising"
              : "Depressurising",
          warning: true,
          cycle: { endsMicros: controller.endsMicros, cycleMicros },
        };
        break;
      }
      default:
        return;
    }
  }
  // Zero timestamps mark an unmeasured atmosphere default. Never pair
  // nominal sea-level pressure with a cycling or evacuated chamber.
  for (const row of atmosphere) {
    if (row.shipId !== shipId || row.compartmentId !== chamber.room) continue;
    if (row.updatedMicros === 0n) continue;
    status.pressureKpa = row.pressureKpa;
    status.unsafe = !row.breathable;
    break;
  }
  return status;
}

/** Only rooms visible in this visit can alarm. The nominal placeholder for
 * an unmeasured room must not mask an unshielded opening to space. A field
 * prevents further loss but does not restore air that has already escaped. */
export function pressureWarnings(
  shipId: string,
  readings: Iterable<{
    shipId: string;
    compartmentId: string;
    breathable: boolean;
  }>,
  entries: readonly { id: string; room: string | null }[],
  {
    doors,
    fields,
  }: { doors: ReadonlyMap<string, boolean>; fields: ReadonlySet<string> },
): string[] {
  const unsafe: string[] = [];
  for (const row of readings) {
    if (row.shipId !== shipId) continue;
    if (
      !row.breathable ||
      entries.some(
        (e) =>
          e.room === row.compartmentId && doors.get(e.id) && !fields.has(e.id),
      )
    )
      unsafe.push(row.compartmentId);
  }
  return unsafe;
}
